import { SubscriptionType } from '../../types'

export const UPGRADE_CANCELATION_DATA = {
  CATEGORY: 'SYSTEM',
  REASON: 'Subscription Upgrade',
} as const

export type UpgradeSourceRef =
  | { subscriptionId: string; membershipId?: never }
  | { membershipId: string; subscriptionId?: never }

/**
 * What an upgrade replaces: a payments subscription or a legacy membership.
 * Knows how to end the current product at period end and how to undo that.
 */
export interface UpgradeSource {
  readonly ref: UpgradeSourceRef
  readonly userId: string
  /** subscription type it counts as (upgrade paths, mail templates) */
  readonly type: SubscriptionType
  readonly currentPeriodEnd: Date

  /** ends the current product at period end; resolves to its end date */
  registerCancelation(upgradeId: string): Promise<Date>
  /** undoes registerCancelation; a cancellation by the user stays in place */
  revokeCancelation(): Promise<void>
}

export function upgradeSelectFor(ref: UpgradeSourceRef) {
  return ref.membershipId
    ? { membership_id: ref.membershipId }
    : { subscription_id: ref.subscriptionId! }
}
