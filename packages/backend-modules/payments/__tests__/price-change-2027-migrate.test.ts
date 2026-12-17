import {
  classify,
  expectedDiscount,
  mapPool,
  parseOptOutUserIds,
  discountKey,
  RENEWAL_FROM,
  SubscriptionFacts,
  MigrationConfig,
} from '../scripts/price-change-2027-migrate-lib'

const DEC_20_2026 = Math.floor(Date.parse('2026-12-20T10:00:00+01:00') / 1000)
const JAN_5_2027 = Math.floor(Date.parse('2027-01-05T10:00:00+01:00') / 1000)

const ctx = {
  oldPriceIds: new Set(['old']),
  newPriceId: 'new',
  optOutCustomers: new Set(['cus_optout']),
  notifiedCustomers: new Set(['cus_1', 'cus_optout']),
  allowTransition: true,
}

const sub = (over: Partial<SubscriptionFacts> = {}): SubscriptionFacts => ({
  id: 'sub_1',
  customer: 'cus_1',
  status: 'active',
  cancelAtPeriodEnd: false,
  cancelAt: null,
  schedule: null,
  metadata: {},
  items: [{ id: 'si_1', priceId: 'old', currentPeriodEnd: JAN_5_2027 }],
  coupons: [],
  ...over,
})

const monthly = { transitionAmountOff: 200 } as MigrationConfig

describe('classify', () => {
  it('renewal from 01.01.2027: migrate without transition coupon', () => {
    expect(classify(sub(), ctx)).toEqual({
      action: 'migrate',
      itemId: 'si_1',
      nextRenewal: JAN_5_2027,
      transition: false,
    })
  })

  it('renewal in December: migrate with transition coupon', () => {
    const c = classify(
      sub({
        items: [{ id: 'si_1', priceId: 'old', currentPeriodEnd: DEC_20_2026 }],
      }),
      ctx,
    )
    expect(c).toMatchObject({ action: 'migrate', transition: true })
  })

  it('renewal exactly at 01.01.2027 00:00 is already 2027', () => {
    const c = classify(
      sub({
        items: [{ id: 'si_1', priceId: 'old', currentPeriodEnd: RENEWAL_FROM }],
      }),
      ctx,
    )
    expect(c).toMatchObject({ action: 'migrate', transition: false })
  })

  it.each([
    [
      'already on new price',
      { items: [{ id: 'si_1', priceId: 'new', currentPeriodEnd: JAN_5_2027 }] },
    ],
    ['status canceled', { status: 'canceled' }],
    ['opt-out', { customer: 'cus_optout' }],
    ['no notice sent', { customer: 'cus_not_notified' }],
    ['cancelling', { cancelAtPeriodEnd: true }],
    ['managed by schedule', { schedule: 'sub_sched_1' }],
    [
      'additional items (recurring donation?)',
      {
        items: [
          { id: 'si_1', priceId: 'old', currentPeriodEnd: JAN_5_2027 },
          { id: 'si_2', priceId: 'donation', currentPeriodEnd: JAN_5_2027 },
        ],
      },
    ],
    [
      'reduced membership',
      { metadata: { 'republik.reduced-price-reason': 'x' } },
    ],
    [
      'U30 – keeps current price',
      { coupons: [{ id: 'c', name: 'Angebot für Junge' }] },
    ],
  ] as [string, Partial<SubscriptionFacts>][])('skips: %s', (reason, over) => {
    expect(classify(sub(over), ctx)).toMatchObject({ action: 'skip', reason })
  })

  it('other discount + renewal in 2027: migrate, discount left untouched (checked by the preview)', () => {
    const c = classify(
      sub({ coupons: [{ id: 'c', name: 'Einstiegsangebot' }] }),
      ctx,
    )
    expect(c).toMatchObject({ action: 'migrate', transition: false })
  })

  it('other discount + renewal in December: migrate with transition coupon (the preview decides)', () => {
    const c = classify(
      sub({
        coupons: [{ id: 'c', name: 'Einstiegsangebot' }],
        items: [{ id: 'si_1', priceId: 'old', currentPeriodEnd: DEC_20_2026 }],
      }),
      ctx,
    )
    expect(c).toMatchObject({ action: 'migrate', transition: true })
  })
})

describe('expectedDiscount (verify)', () => {
  it('transition coupon pending for a December renewal', () => {
    expect(expectedDiscount(monthly, DEC_20_2026, true)).toBe(200)
  })
  it('no discount once the renewal is in 2027', () => {
    expect(expectedDiscount(monthly, JAN_5_2027, true)).toBe(0)
    expect(expectedDiscount(monthly, DEC_20_2026, false)).toBe(0)
  })
})

describe('mapPool', () => {
  it('keeps order and limits concurrency', async () => {
    let running = 0
    let max = 0
    const result = await mapPool([1, 2, 3, 4, 5, 6], 2, async (n) => {
      running++
      max = Math.max(max, running)
      await new Promise((r) => setTimeout(r, 5))
      running--
      return n * 2
    })
    expect(result).toEqual([2, 4, 6, 8, 10, 12])
    expect(max).toBe(2)
  })
})

describe('parseOptOutUserIds', () => {
  const U1 = '3f2504e0-4f89-41d3-9a0c-0305e82c3301'
  const U2 = '9b2c1a7e-1234-4abc-8def-0123456789ab'
  it('reads the first column, with or without a header', () => {
    expect(parseOptOutUserIds(`${U1}\n${U2}\n`)).toEqual({
      ids: [U1, U2],
      header: null,
    })
    expect(
      parseOptOutUserIds(`userId,email\n${U1},a@b.ch\n"${U2}";x\n\n`),
    ).toEqual({ ids: [U1, U2], header: 'userId,email' })
  })
  it('dedupes and lowercases', () => {
    expect(parseOptOutUserIds(`${U1.toUpperCase()}\n${U1}`).ids).toEqual([U1])
  })
  it('fails on a line without a user id (no silent drop)', () => {
    expect(() =>
      parseOptOutUserIds(`${U1}\nsomeone@example.ch\n${U2}`),
    ).toThrow(/line 2/)
    expect(() => parseOptOutUserIds(`email,userId\na@b.ch,${U1}`)).toThrow(
      /line 1, 2/,
    )
  })
  it('does not take a broken first id for a header', () => {
    expect(() => parseOptOutUserIds(`${U1.slice(0, 30)}\n${U2}`)).toThrow(
      /line 1/,
    )
  })
})

describe('discountKey', () => {
  it('is order-independent and changes when a discount is added', () => {
    const a = { id: 'c1', name: null, discountId: 'di_1' }
    const b = { id: 'c2', name: null, discountId: 'di_2' }
    expect(discountKey({ coupons: [a, b] })).toBe(
      discountKey({ coupons: [b, a] }),
    )
    expect(discountKey({ coupons: [a] })).not.toBe(
      discountKey({ coupons: [a, b] }),
    )
    expect(discountKey({ coupons: [] })).toBe('')
  })
})
