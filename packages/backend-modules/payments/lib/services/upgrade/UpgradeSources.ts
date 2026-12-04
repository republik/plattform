import { PgDb } from 'pogi'
import { Logger } from '@orbiting/backend-modules-logger'
import { BillingRepo } from '../../database/BillingRepo'
import { CancelationRepo } from '../../database/CancelationRepo'
import {
  LegacyMembership,
  LegacyMembershipRepo,
} from '../../database/LegacyMembershipRepo'
import { Upgrade } from '../../database/SubscriptionUpgradeRepo'
import { Subscription } from '../../types'
import { PaymentService } from '../PaymentService'
import { LegacyMonthlyAboUpgradeSource } from './LegacyMonthlyAboUpgradeSource'
import { SubscriptionUpgradeSource } from './SubscriptionUpgradeSource'
import { UpgradeSource } from './UpgradeSource'

export type ActiveLegacyMembership = {
  membership: LegacyMembership
  /** set if the membership can be upgraded through the shop */
  upgradeSource: UpgradeSource | null
}

/** Resolves the UpgradeSource for subscriptions and legacy memberships. */
export class UpgradeSources {
  private billingRepo: BillingRepo
  private cancelationRepo: CancelationRepo
  private legacyRepo: LegacyMembershipRepo

  constructor(
    pgdb: PgDb,
    private readonly paymentService: PaymentService,
    private readonly logger: Logger,
  ) {
    this.billingRepo = new BillingRepo(pgdb)
    this.cancelationRepo = new CancelationRepo(pgdb)
    this.legacyRepo = new LegacyMembershipRepo(pgdb)
  }

  fromSubscription(subscription: Subscription): UpgradeSource {
    return new SubscriptionUpgradeSource(
      subscription,
      this.cancelationRepo,
      this.paymentService,
      this.logger,
    )
  }

  async forUpgrade(upgrade: Upgrade): Promise<UpgradeSource> {
    const id = upgrade.membershipId ?? upgrade.subscriptionId
    if (!id) {
      throw new Error('Upgrade has no source')
    }
    return this.byId(id)
  }

  /** subscription or legacy membership id */
  async byId(id: string): Promise<UpgradeSource> {
    const subscription = await this.billingRepo.getSubscription({ id })
    if (subscription) {
      return this.fromSubscription(subscription)
    }

    const membership = await this.legacyRepo.findMembership(id)
    if (membership && LegacyMonthlyAboUpgradeSource.isCandidate(membership)) {
      return LegacyMonthlyAboUpgradeSource.load(
        membership,
        this.legacyRepo,
        this.paymentService,
      )
    }

    throw new Error('Unknown subscription')
  }

  async activeLegacyMembership(
    userId: string,
  ): Promise<ActiveLegacyMembership | null> {
    const membership = await this.legacyRepo.findActiveMembership(userId)
    if (!membership) {
      return null
    }

    // users with a dormant membership are excluded for now: it would be
    // activated when the current one ends
    if (
      !LegacyMonthlyAboUpgradeSource.isCandidate(membership) ||
      (await this.legacyRepo.hasDormantMembership(userId))
    ) {
      return { membership, upgradeSource: null }
    }

    const source = await LegacyMonthlyAboUpgradeSource.load(
      membership,
      this.legacyRepo,
      this.paymentService,
    )
    return { membership, upgradeSource: source.isActive ? source : null }
  }
}
