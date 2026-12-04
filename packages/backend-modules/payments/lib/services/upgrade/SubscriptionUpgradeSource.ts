import { Logger } from '@orbiting/backend-modules-logger'
import { CancelationRepo } from '../../database/CancelationRepo'
import { Subscription } from '../../types'
import { PaymentService } from '../PaymentService'
import { UPGRADE_CANCELATION_DATA, UpgradeSource } from './UpgradeSource'

export class SubscriptionUpgradeSource implements UpgradeSource {
  constructor(
    private readonly subscription: Subscription,
    private readonly cancelationRepo: CancelationRepo,
    private readonly paymentService: PaymentService,
    private readonly logger: Logger,
  ) {}

  get ref() {
    return { subscriptionId: this.subscription.id }
  }
  get userId() {
    return this.subscription.userId
  }
  get type() {
    return this.subscription.type
  }
  get currentPeriodEnd() {
    return this.subscription.currentPeriodEnd
  }

  async registerCancelation(): Promise<Date> {
    const sub = this.subscription
    if (sub.cancelAtPeriodEnd && sub.cancelAt) {
      return sub.cancelAt
    }

    await this.cancelationRepo.insertCancelation(sub.id, {
      category: UPGRADE_CANCELATION_DATA.CATEGORY,
      reason: UPGRADE_CANCELATION_DATA.REASON,
      suppressConfirmation: true,
      suppressWinback: true,
    })

    const remoteSub = await this.paymentService.updateSubscription(
      sub.company,
      sub.externalId,
      { cancel_at_period_end: true },
    )

    return new Date(remoteSub.cancel_at! * 1000)
  }

  async revokeCancelation(): Promise<void> {
    const sub = this.subscription
    const systemCancelation = await this.cancelationRepo.getOne(
      {
        subscriptionId: sub.id,
        category: UPGRADE_CANCELATION_DATA.CATEGORY,
        reason: UPGRADE_CANCELATION_DATA.REASON,
        revokedAt: null,
      },
      { createdAt: 'desc' },
    )
    if (!systemCancelation) {
      this.logger.info(
        { subscriptionId: sub.id },
        'no system cancelation found. Keeping cancelation state in place',
      )
      return
    }

    await this.cancelationRepo.updateCancelation(systemCancelation.id, {
      revokedAt: new Date(),
    })
    await this.paymentService.updateSubscription(sub.company, sub.externalId, {
      cancel_at_period_end: false,
    })
  }
}
