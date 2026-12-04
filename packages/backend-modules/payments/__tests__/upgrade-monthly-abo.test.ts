jest.mock('../lib/config', () => ({
  getConfig: () => ({
    MONTHLY_SUBSCRIPTION_STRIPE_PRODUCT_ID: 'prod_monthly',
    YEARLY_SUBSCRIPTION_STRIPE_PRODUCT_ID: 'prod_yearly',
    BENEFACTOR_SUBSCRIPTION_STRIPE_PRODUCT_ID: 'prod_benefactor',
  }),
}))

import {
  AvailabilityContext,
  EMPTY_AVAILABILITY_CONTEXT,
  resolveOfferAvailability,
} from '../lib/shop/availability'
import { OfferService } from '../lib/services/OfferService'
import { LegacyMonthlyAboUpgradeSource } from '../lib/services/upgrade/LegacyMonthlyAboUpgradeSource'
import { REPUBLIK_PAYMENTS_UPGRADE_REF } from '../lib/constants'

const offerService = new OfferService([])
const periodEnd = new Date('2027-01-15T00:00:00Z')

const kind = (offerId: string, ctx: Partial<AvailabilityContext>) =>
  resolveOfferAvailability(
    offerId,
    { ...EMPTY_AVAILABILITY_CONTEXT, ...ctx },
    offerService,
  ).kind

describe('offer availability', () => {
  const legacyMonthly = {
    upgradeSource: {
      type: 'MONTHLY_SUBSCRIPTION' as const,
      currentPeriodEnd: periodEnd,
    },
  }

  it('lets an upgradeable legacy MONTHLY_ABO upgrade like a monthly subscription', () => {
    for (const offer of ['YEARLY', 'YEARLY_REDUCED', 'STUDENT', 'BENEFACTOR']) {
      expect(kind(offer, legacyMonthly)).toBe('UPGRADEABLE')
    }
    expect(kind('MONTHLY', legacyMonthly)).toBe('UNAVAILABLE_CURRENT')
    expect(kind('DONATION', legacyMonthly)).toBe('UNAVAILABLE')
    expect(
      resolveOfferAvailability(
        'YEARLY',
        { ...EMPTY_AVAILABILITY_CONTEXT, ...legacyMonthly },
        offerService,
      ).startDate,
    ).toBe(periodEnd)
  })

  it('blocks a second upgrade while one is pending', () => {
    expect(
      kind('YEARLY', { ...legacyMonthly, hasUnresolvedUpgrades: true }),
    ).toBe('UNAVAILABLE_UPGRADE_PENDING')
  })

  it('keeps other legacy memberships out of the shop, except DONATION for ABO / BENEFACTOR_ABO', () => {
    expect(kind('YEARLY', { legacyMembershipType: 'ABO' })).toBe('UNAVAILABLE')
    expect(kind('YEARLY', { legacyMembershipType: 'MONTHLY_ABO' })).toBe(
      'UNAVAILABLE',
    )
    expect(kind('DONATION', { legacyMembershipType: 'ABO' })).toBe(
      'PURCHASABLE',
    )
    expect(kind('DONATION', { legacyMembershipType: 'BENEFACTOR_ABO' })).toBe(
      'PURCHASABLE',
    )
    expect(kind('DONATION', { legacyMembershipType: 'YEARLY_ABO' })).toBe(
      'UNAVAILABLE',
    )
  })

  it('keeps gifts purchasable for everyone', () => {
    expect(kind('GIFT_YEARLY', { legacyMembershipType: 'ABO' })).toBe(
      'PURCHASABLE',
    )
    expect(kind('GIFT_YEARLY', legacyMonthly)).toBe('PURCHASABLE')
  })

  it('without membership or subscription', () => {
    expect(kind('YEARLY', {})).toBe('PURCHASABLE')
    expect(kind('DONATION', {})).toBe('UNAVAILABLE')
  })
})

describe('LegacyMonthlyAboUpgradeSource', () => {
  const membership = {
    id: 'membership-1',
    userId: 'user-1',
    typeName: 'MONTHLY_ABO',
    subscriptionId: 'sub_legacy',
    renew: true,
  }
  const cancelAt = Math.floor(periodEnd.getTime() / 1000)

  const setup = (cancelAtPeriodEnd: boolean, hasUpgradeCancellation = true) => {
    const repo = {
      cancel: jest.fn(),
      hasCancellation: jest.fn().mockResolvedValue(hasUpgradeCancellation),
      revokeCancellation: jest.fn(),
    }
    const paymentService = {
      getSubscription: jest.fn().mockResolvedValue({
        status: 'active',
        cancel_at_period_end: cancelAtPeriodEnd,
        items: {
          data: [
            {
              object: 'subscription_item',
              price: { product: 'prod_monthly' },
              current_period_end: cancelAt,
            },
          ],
        },
      }),
      updateSubscription: jest.fn().mockResolvedValue({ cancel_at: cancelAt }),
    }
    return { repo, paymentService }
  }

  const load = ({ repo, paymentService }: ReturnType<typeof setup>) =>
    LegacyMonthlyAboUpgradeSource.load(
      membership,
      repo as any,
      paymentService as any,
    )

  it('counts as a monthly subscription ending at the Stripe period end', async () => {
    const source = await load(setup(false))
    expect(source.type).toBe('MONTHLY_SUBSCRIPTION')
    expect(source.ref).toEqual({ membershipId: 'membership-1' })
    expect(source.currentPeriodEnd).toEqual(periodEnd)
  })

  it('cancels a renewing membership for the upgrade and undoes it', async () => {
    const deps = setup(false)
    const source = await load(deps)

    await expect(source.registerCancelation('upgrade-1')).resolves.toEqual(
      periodEnd,
    )
    expect(deps.repo.cancel).toHaveBeenCalledWith(
      'membership-1',
      expect.objectContaining({ category: 'SYSTEM' }),
    )
    expect(deps.paymentService.updateSubscription).toHaveBeenCalledWith(
      'REPUBLIK',
      'sub_legacy',
      {
        cancel_at_period_end: true,
        metadata: { [REPUBLIK_PAYMENTS_UPGRADE_REF]: 'upgrade-1' },
      },
    )

    await source.revokeCancelation()
    expect(deps.paymentService.updateSubscription).toHaveBeenLastCalledWith(
      'REPUBLIK',
      'sub_legacy',
      {
        metadata: { [REPUBLIK_PAYMENTS_UPGRADE_REF]: '' },
        cancel_at_period_end: false,
      },
    )
    expect(deps.repo.revokeCancellation).toHaveBeenCalled()
  })

  it("keeps the user's own cancellation", async () => {
    const deps = setup(true, false)
    const source = await load(deps)

    await source.registerCancelation('upgrade-1')
    expect(deps.repo.cancel).not.toHaveBeenCalled()

    await source.revokeCancelation()
    expect(deps.paymentService.updateSubscription).toHaveBeenLastCalledWith(
      'REPUBLIK',
      'sub_legacy',
      {
        metadata: { [REPUBLIK_PAYMENTS_UPGRADE_REF]: '' },
      },
    )
    expect(deps.repo.revokeCancellation).not.toHaveBeenCalled()
  })

  it('rolls back the membership cancellation if Stripe fails', async () => {
    const deps = setup(false)
    deps.paymentService.updateSubscription.mockRejectedValueOnce(
      new Error('stripe down'),
    )
    const source = await load(deps)

    await expect(source.registerCancelation('upgrade-1')).rejects.toThrow(
      'stripe down',
    )
    expect(deps.repo.revokeCancellation).toHaveBeenCalled()
  })
})
