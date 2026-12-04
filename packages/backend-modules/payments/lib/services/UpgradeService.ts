import Stripe from 'stripe'
import { PgDb } from 'pogi'
import { Logger } from '@orbiting/backend-modules-logger'
import { Item, PaymentService } from './PaymentService'
import { CustomerInfoService } from './CustomerInfoService'
import {
  SubscriptionUpgradeRepo,
  Upgrade,
  UpgradeSelect,
} from '../database/SubscriptionUpgradeRepo'
import { User } from '@orbiting/backend-modules-types'
import Auth from '@orbiting/backend-modules-auth'
import { OfferService } from './OfferService'
import { activeOffers } from '../shop'
import { Company, DiscountOption, Subscription } from '../types'
import { LineItem } from '../shop/CheckoutSessionBuilder'
import { lookupKeysForItems, priceForItem } from '../shop/utils'
import { AvailabilityContext } from '../shop/availability'
import { REPUBLIK_PAYMENTS_SUBSCRIPTION_REPLACES } from '../constants'
import { UpgradeSource, upgradeSelectFor } from './upgrade/UpgradeSource'
import { UpgradeSources } from './upgrade/UpgradeSources'

export { UPGRADE_CANCELATION_DATA } from './upgrade/UpgradeSource'

type SubscriptionUpgrade = {
  status: string
  createdAt: Date
  updatedAt: Date
}

export type SubscriptionUpgradeConfig = {
  offerId: string
  discount?: DiscountOption
  donation?: { amount: number }
  promoCode?: string
  metadata?: Record<string, string | number | null>
}

export class UpgradeService {
  private paymentService: PaymentService
  private customerInfoService: CustomerInfoService
  private subscriptionUpgradeRepo: SubscriptionUpgradeRepo
  private sources: UpgradeSources
  private offerService: OfferService
  private logger: Logger

  public constructor(pgdb: PgDb, logger: Logger) {
    this.paymentService = new PaymentService()
    this.customerInfoService = new CustomerInfoService(pgdb)
    this.subscriptionUpgradeRepo = new SubscriptionUpgradeRepo(pgdb)
    this.sources = new UpgradeSources(pgdb, this.paymentService, logger)
    this.offerService = new OfferService(activeOffers())
    this.logger = logger
  }

  public async getUpgrade(upgradeId: string) {
    return this.subscriptionUpgradeRepo.getSubscriptionUpgrade(upgradeId)
  }

  public async getUpgradeSource(upgrade: Upgrade): Promise<UpgradeSource> {
    return this.sources.forUpgrade(upgrade)
  }

  /**
   * What the user could upgrade from. An active legacy membership takes
   * precedence over a payments subscription.
   */
  public async loadAvailabilityContext(
    userId: string,
    activeSubscription: Subscription | null | undefined,
  ): Promise<AvailabilityContext & { upgradeSource: UpgradeSource | null }> {
    const [legacy, hasUnresolvedUpgrades] = await Promise.all([
      this.sources.activeLegacyMembership(userId),
      this.hasUnresolvedUpgrades({ user_id: userId }),
    ])

    if (legacy) {
      return {
        upgradeSource: legacy.upgradeSource,
        legacyMembershipType: legacy.upgradeSource
          ? null
          : legacy.membership.typeName,
        hasUnresolvedUpgrades,
      }
    }

    return {
      upgradeSource: activeSubscription
        ? this.sources.fromSubscription(activeSubscription)
        : null,
      legacyMembershipType: null,
      hasUnresolvedUpgrades,
    }
  }

  public async initializeSubscriptionUpgrade(
    userId: string,
    source: UpgradeSource,
    args: SubscriptionUpgradeConfig,
  ) {
    this.offerService.isValidSubscriptionOffer(args.offerId)
    const company = this.offerService.getOfferMerchant(args.offerId)
    const subscriptionType = this.offerService.getSubscriptionType(args.offerId)

    if (await this.hasUnresolvedUpgrades(upgradeSelectFor(source.ref))) {
      throw new Error('Subscription has unresoved upgrades')
    }

    return await this.subscriptionUpgradeRepo.saveSubscriptionUpgrade({
      userId: userId,
      company: company,
      ...source.ref,
      subscriptionType: subscriptionType,
      scheduledStart: source.currentPeriodEnd,
      upgradeConfig: args,
      status: 'initialized',
    })
  }

  /** @param id subscription or legacy membership id */
  public async cancelSubscriptionUpgrade(
    actor: User,
    id: string,
  ): Promise<SubscriptionUpgrade> {
    this.logger.debug({ id, actor }, 'canceling subscription update')

    const source = await this.sources.byId(id)
    Auth.Roles.ensureUserIsMeOrInRoles({ id: source.userId }, actor, [
      'admin',
      'supporter',
    ])

    const upgrades =
      await this.subscriptionUpgradeRepo.getUnresolvedSubscriptionUpgrades(
        upgradeSelectFor(source.ref),
      )

    if (upgrades.length === 0) {
      throw new Error('no upgrade to cancel')
    }

    const [upgrade] = upgrades

    const res = await this.paymentService.cancelScheduleSubscription(
      'PROJECT_R',
      upgrade.externalId,
    )

    await source.revokeCancelation()

    return this.subscriptionUpgradeRepo.updateSubscriptionUpgrade(upgrade.id, {
      status: res.status,
    })
  }

  public async nonInteractiveSubscriptionUpgrade(upgradeId: string) {
    let upgrade = await this.markUpgradeAsProcessing(upgradeId)
    const source = await this.validateNoOtherUpgradesAreInProgress(upgrade)
    const args = upgrade.upgradeConfig as SubscriptionUpgradeConfig

    this.logger.debug({ source: source.ref }, 'scheduling subscription update')

    this.offerService.isValidSubscriptionOffer(args.offerId)

    const scheduledStart = await source.registerCancelation(upgrade.id)

    upgrade = await this.subscriptionUpgradeRepo.updateSubscriptionUpgrade(
      upgrade.id,
      {
        status: 'pending',
        scheduledStart,
      },
    )

    const { items, additionalItems } = await this.buildUpgradeItems(args)

    const companyName = this.offerService.getOfferMerchant(args.offerId)

    const discounts = await this.resolveDiscount(companyName, args)

    const subscriptionUpgrade = await this.paymentService.scheduleSubscription(
      companyName,
      await this.getCustomerId(companyName, source.userId),
      {
        internalRef: upgrade.id,
        items: items,
        add_invoice_items: additionalItems,
        discounts: discounts,
        startDate: Math.floor(scheduledStart.getTime() / 1000),
        metadata: source.ref.membershipId
          ? {
              ...args.metadata,
              [REPUBLIK_PAYMENTS_SUBSCRIPTION_REPLACES]: `monthly_abo:${source.ref.membershipId}`,
            }
          : args.metadata,
        collectionMethod: 'charge_automatically',
      },
    )

    return this.subscriptionUpgradeRepo.updateSubscriptionUpgrade(upgrade.id, {
      externalId: subscriptionUpgrade.id,
      status: 'registered',
    })
  }

  private async resolveDiscount(
    companyName: Company,
    args: SubscriptionUpgradeConfig,
  ) {
    this.logger.debug({ args }, 'resolving discount')

    if (args?.discount?.type === 'PROMO') {
      const promotion = await this.paymentService.getPromotionById(
        companyName,
        args.discount.value.id,
      )
      this.logger.debug({ promotion }, 'transforming promotion')
      if (promotion) {
        return [{ coupon: promotion.coupon.id }]
      }
    } else if (args?.discount?.type === 'DISCOUNT') {
      return [{ coupon: args.discount.value.id }]
    }
    return []
  }

  public async markUpgradeAsProcessing(upgradeId: string) {
    return await this.subscriptionUpgradeRepo.updateSubscriptionUpgrade(
      upgradeId,
      {
        status: 'processing',
      },
    )
  }

  public async markUpgradeAsResolved(
    upgradeId: string,
    subscriptionStatus: Stripe.Subscription.Status,
  ) {
    const upgrade = await this.subscriptionUpgradeRepo.getSubscriptionUpgrade(
      upgradeId,
    )

    if (upgrade?.externalId && subscriptionStatus === 'active') {
      try {
        await this.paymentService.releaseScheduleSubscription(
          'PROJECT_R',
          upgrade.externalId,
        )
      } catch (e) {
        // schedule may already be released/canceled (retried webhook, manual fix) — don't block resolution on it
        this.logger.info(
          { upgradeId, externalId: upgrade.externalId, error: e },
          'failed to release subscription schedule; continuing',
        )
      }
    } else if (upgrade?.externalId) {
      this.logger.info(
        { upgradeId, externalId: upgrade.externalId, subscriptionStatus },
        'subscription not active yet; not releasing schedule',
      )
    }

    return await this.subscriptionUpgradeRepo.updateSubscriptionUpgrade(
      upgradeId,
      {
        status: 'resolved',
      },
    )
  }

  async hasUnresolvedUpgrades(select: UpgradeSelect) {
    const upgrades =
      await this.subscriptionUpgradeRepo.getUnresolvedSubscriptionUpgrades(
        select,
      )
    return upgrades.length > 0
  }

  async previewInvoiceBreakdown(company: Company, upgradeId: string) {
    const upgrade = await this.getUpgrade(upgradeId)
    if (!upgrade) {
      return null
    }

    const { items, additionalItems } = await this.buildUpgradeItems(
      upgrade.upgradeConfig,
    )

    const discount = this.offerService.buildDiscount(
      upgrade.upgradeConfig.discount,
    )

    const invoicePreview = await this.paymentService.getInvoicePreview(
      company,
      {
        preview_mode: 'next',
        subscription_details: {
          items: items,
        },
        invoice_items: additionalItems,
        discounts: discount ?? [],
      },
    )

    return {
      total: invoicePreview.total,
      discount:
        invoicePreview.total_discount_amounts?.reduce((acc, d) => {
          return acc + d.amount
        }, 0) || 0,
      tax:
        invoicePreview.total_taxes?.reduce((acc, t) => {
          return acc + t.amount
        }, 0) || 0,
      startDate: upgrade.scheduledStart,
    }
  }

  private async getCustomerId(company: Company, userId: string) {
    const customer = await this.customerInfoService.getCustomerIdForCompany(
      userId,
      company,
    )
    if (customer !== null) {
      return customer.customerId
    }

    return await this.customerInfoService.createCustomer(company, userId)
  }

  private async validateNoOtherUpgradesAreInProgress(
    upgrade: Upgrade,
  ): Promise<UpgradeSource> {
    const source = await this.sources.forUpgrade(upgrade)

    const inProgress = await this.hasUnresolvedUpgrades({
      'id !=': upgrade.id,
      ...upgradeSelectFor(source.ref),
    })
    if (inProgress) {
      throw new Error('Other Upgrade in progress')
    }

    return source
  }

  async buildUpgradeItems(
    args: SubscriptionUpgradeConfig,
  ): Promise<{ items: Item[]; additionalItems: LineItem[] }> {
    this.offerService.isValidOffer(args.offerId)
    const companyName = this.offerService.getOfferMerchant(args.offerId)

    const offerItems = this.offerService.getOfferItems(args.offerId) ?? []

    const prices = await this.paymentService.getPrices(
      companyName,
      lookupKeysForItems(offerItems),
    )
    const items: Item[] = offerItems.flatMap((offerItem) => {
      const p = priceForItem(prices, offerItem)
      return p ? [{ price: p.id, quantity: 1 }] : []
    })
    const additionalItems: LineItem[] = []

    if (
      args.donation !== undefined ||
      this.offerService.supportsDonations(args.offerId)
    ) {
      const donation = this.offerService.buildDonationItem(args.donation)
      this.logger.debug(donation, 'donation')
      if (donation?.type === 'Item') {
        items.push(donation.data)
      } else if (donation?.type === 'OnetimeItem')
        additionalItems.push(donation.data)
    }

    return { items, additionalItems }
  }
}
