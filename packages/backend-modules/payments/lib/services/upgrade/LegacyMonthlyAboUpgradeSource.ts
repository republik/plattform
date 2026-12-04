import Stripe from 'stripe'
import { REPUBLIK_PAYMENTS_UPGRADE_REF } from '../../constants'
import {
  LegacyMembership,
  LegacyMembershipRepo,
} from '../../database/LegacyMembershipRepo'
import { getAboPriceItem } from '../../shop/utils'
import { PaymentService } from '../PaymentService'
import { UPGRADE_CANCELATION_DATA, UpgradeSource } from './UpgradeSource'

const COMPANY = 'REPUBLIK' // legacy monthly subscriptions live on the Republik account

const CANCELLATION = {
  category: UPGRADE_CANCELATION_DATA.CATEGORY,
  reason: UPGRADE_CANCELATION_DATA.REASON,
}

/**
 * Legacy MONTHLY_ABO membership (pledge system) backed by a Stripe
 * subscription. Counts as MONTHLY_SUBSCRIPTION for upgrades.
 */
export class LegacyMonthlyAboUpgradeSource implements UpgradeSource {
  readonly type = 'MONTHLY_SUBSCRIPTION'

  private constructor(
    private readonly membership: LegacyMembership & { subscriptionId: string },
    private readonly stripeSub: Stripe.Subscription,
    private readonly repo: LegacyMembershipRepo,
    private readonly paymentService: PaymentService,
  ) {}

  static isCandidate(
    m: LegacyMembership,
  ): m is LegacyMembership & { subscriptionId: string } {
    return m.typeName === 'MONTHLY_ABO' && !!m.subscriptionId
  }

  static async load(
    membership: LegacyMembership & { subscriptionId: string },
    repo: LegacyMembershipRepo,
    paymentService: PaymentService,
  ) {
    const stripeSub = await paymentService.getSubscription(
      COMPANY,
      membership.subscriptionId,
    )
    if (!stripeSub) {
      throw new Error('Unknown subscription')
    }
    return new LegacyMonthlyAboUpgradeSource(
      membership,
      stripeSub,
      repo,
      paymentService,
    )
  }

  get ref() {
    return { membershipId: this.membership.id }
  }
  get userId() {
    return this.membership.userId
  }
  get currentPeriodEnd() {
    const item =
      this.stripeSub.items.data.find(getAboPriceItem) ??
      this.stripeSub.items.data[0]
    return new Date(item.current_period_end * 1000)
  }
  get isActive() {
    return this.stripeSub.status === 'active'
  }

  async registerCancelation(upgradeId: string): Promise<Date> {
    // a user who already cancelled keeps their own cancellation
    const cancelledByUser = this.stripeSub.cancel_at_period_end
    if (!cancelledByUser) {
      await this.repo.cancel(this.membership.id, CANCELLATION)
    }

    try {
      const sub = await this.paymentService.updateSubscription(
        COMPANY,
        this.membership.subscriptionId,
        {
          cancel_at_period_end: true,
          metadata: { [REPUBLIK_PAYMENTS_UPGRADE_REF]: upgradeId },
        },
      )
      return new Date(sub.cancel_at! * 1000)
    } catch (e) {
      if (!cancelledByUser) {
        await this.repo.revokeCancellation(this.membership.id, CANCELLATION)
      }
      throw e
    }
  }

  async revokeCancelation(): Promise<void> {
    const cancelledForUpgrade = await this.repo.hasCancellation(
      this.membership.id,
      CANCELLATION,
    )

    // Stripe first: if the DB update fails, the legacy webhook still sets
    // renew from cancel_at_period_end
    await this.paymentService.updateSubscription(
      COMPANY,
      this.membership.subscriptionId,
      {
        metadata: { [REPUBLIK_PAYMENTS_UPGRADE_REF]: '' },
        ...(cancelledForUpgrade ? { cancel_at_period_end: false } : {}),
      },
    )

    if (cancelledForUpgrade) {
      await this.repo.revokeCancellation(this.membership.id, CANCELLATION)
    }
  }
}
