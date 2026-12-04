import Stripe from 'stripe'
import { PaymentService } from '../services/PaymentService'
import { PgDb } from 'pogi'
import { SubscriptionService } from '../services/SubscriptionService'
import { APIDiscountResult, Offer, OfferAPIResult } from '../types'
import { UpgradeService } from '../services/UpgradeService'
import { Logger } from '@orbiting/backend-modules-types'
import {
  activeDefaultPromotionCode,
  lookupKeysForItems,
  priceForItem,
  promotionToDiscount,
} from './utils'
import { OfferService } from '../services/OfferService'
import {
  Availability,
  AvailabilityContext,
  EMPTY_AVAILABILITY_CONTEXT,
  resolveOfferAvailability,
} from './availability'

export class OfferBuilder {
  private offerService: OfferService
  private paymentService: PaymentService
  private subscriptionService: SubscriptionService
  private upgradeService: UpgradeService
  private offers: Offer[]
  private promoCode?: string
  private priceData?: Stripe.Price[]
  private context: {
    userId?: string
    availability?: Promise<AvailabilityContext>
  }

  constructor(
    offerService: OfferService,
    paymentService: PaymentService,
    pgdb: PgDb,
    offer: Offer | Offer[],
    logger: Logger,
  ) {
    this.offerService = offerService
    this.paymentService = paymentService
    this.subscriptionService = new SubscriptionService(pgdb)
    this.upgradeService = new UpgradeService(pgdb, logger)
    this.context = {}

    this.offers = Array.isArray(offer) ? offer : [offer]
  }

  withContext(context: Record<string, any>): this {
    this.context = { ...context }

    if (this.context.userId) {
      const userId = this.context.userId

      this.context.availability = (async () => {
        const subs = await this.subscriptionService.listSubscriptions(userId, [
          'active',
          'past_due',
          'unpaid',
        ])
        return this.upgradeService.loadAvailabilityContext(userId, subs[0])
      })()
    }

    return this
  }

  withPromoCode(promoCode?: string): this {
    this.promoCode = promoCode
    return this
  }

  async build(): Promise<OfferAPIResult> {
    if (!this.priceData) await this.fetchPrices()
    return this.buildOfferData(this.offers[0])
  }

  async buildAll(): Promise<OfferAPIResult[]> {
    if (!this.priceData) await this.fetchPrices()
    return Promise.all(this.offers.map((offer) => this.buildOfferData(offer)))
  }

  private async fetchPrices() {
    const lookupKeys = this.offers.flatMap((o) => lookupKeysForItems(o.items))

    this.priceData = await this.paymentService.getPrices(
      this.offers[0].company,
      lookupKeys,
    )
  }

  private async buildOfferData(offer: Offer): Promise<OfferAPIResult> {
    const price = priceForItem(this.priceData!, offer.items[0])!

    const discount = await this.resolveDiscount(offer)
    const availability = await this.resolveAvailability(offer)

    return {
      ...offer,
      availability: availability.kind,
      startDate: availability.startDate,
      price: this.formatPrice(price),
      discount: discount ?? undefined,
    }
  }

  private async resolveAvailability(offer: Offer): Promise<Availability> {
    return resolveOfferAvailability(
      offer.id,
      (await this.context.availability) ?? EMPTY_AVAILABILITY_CONTEXT,
      this.offerService,
    )
  }

  private async resolveDiscount(
    offer: Offer,
  ): Promise<APIDiscountResult | null> {
    if (offer.fixedDiscount) {
      const promotion = await this.paymentService.getPromotionByCode(
        offer.company,
        offer.fixedDiscount,
      )

      return promotion ? promotionToDiscount(promotion) : null
    }

    if (this.promoCode && offer.allowPromotions) {
      const promotion = await this.paymentService.getPromotionByCode(
        offer.company,
        this.promoCode,
      )
      if (promotion) return promotionToDiscount(promotion)
    }

    const defaultPromoCode = activeDefaultPromotionCode(offer)
    if (defaultPromoCode) {
      const promotion = await this.paymentService.getPromotionByCode(
        offer.company,
        defaultPromoCode,
      )
      if (promotion) return promotionToDiscount(promotion)
    }

    return null
  }

  private formatPrice(price: Stripe.Price | null) {
    if (!price) {
      return {
        amount: 0,
        currency: 'chf',
      }
    }

    return {
      amount: price.unit_amount!,
      currency: price.currency,
      recurring: price.recurring
        ? {
            interval: price.recurring.interval as 'year' | 'month',
            intervalCount: price.recurring.interval_count,
          }
        : undefined,
    }
  }
}
