import type { OfferService } from '../services/OfferService'
import type { UpgradeSource } from '../services/upgrade/UpgradeSource'
import { OfferAvailability, OfferId } from '../types'

export type AvailabilityContext = {
  /** what an upgrade would replace: active subscription or upgradeable legacy membership */
  upgradeSource: Pick<UpgradeSource, 'type' | 'currentPeriodEnd'> | null
  /** active legacy membership that can't be upgraded through the shop */
  legacyMembershipType: string | null
  hasUnresolvedUpgrades: boolean
}

export const EMPTY_AVAILABILITY_CONTEXT: AvailabilityContext = {
  upgradeSource: null,
  legacyMembershipType: null,
  hasUnresolvedUpgrades: false,
}

export type Availability = { kind: OfferAvailability; startDate?: Date }

/** Single source of truth for the shop (offers) and the checkout. */
export function resolveOfferAvailability(
  offerId: OfferId | string,
  ctx: AvailabilityContext,
  offerService: Pick<OfferService, 'resolveUpgradePaths'>,
): Availability {
  if (offerId.startsWith('GIFT')) return { kind: 'PURCHASABLE' }

  if (ctx.legacyMembershipType) {
    if (
      offerId === 'DONATION' &&
      ['ABO', 'BENEFACTOR_ABO'].includes(ctx.legacyMembershipType)
    ) {
      return { kind: 'PURCHASABLE', startDate: new Date() }
    }
    return { kind: 'UNAVAILABLE' }
  }

  const current = ctx.upgradeSource
  if (current) {
    const upgradePaths: string[] = offerService.resolveUpgradePaths(
      current.type,
    )
    if (upgradePaths.includes(offerId)) {
      if (offerId === 'DONATION') {
        return { kind: 'PURCHASABLE', startDate: new Date() }
      }
      if (ctx.hasUnresolvedUpgrades) {
        return { kind: 'UNAVAILABLE_UPGRADE_PENDING' }
      }
      return { kind: 'UPGRADEABLE', startDate: current.currentPeriodEnd }
    }

    const [offerType] = offerId.split('_')
    const [currentType] = current.type.split('_')
    if (offerType === currentType) return { kind: 'UNAVAILABLE_CURRENT' }

    return { kind: 'UNAVAILABLE' }
  }

  // donations are only available for members of Project R (cases above)
  if (offerId === 'DONATION') return { kind: 'UNAVAILABLE' }

  return { kind: 'PURCHASABLE', startDate: new Date() }
}
