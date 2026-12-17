const {
  classify,
  checkAfterInsert,
  parseOptOutUserIds,
} = require('../../../lib/priceChange2027/autoPayPledges')

const membership = { userId: 'u1' }
const JAN_5_2027 = '2027-01-05T10:00:00+01:00'
const DEC_20_2026 = '2026-12-20T10:00:00+01:00'
const baseline = {
  userId: 'u1',
  pledgeId: 'pl_old',
  total: 24000,
  withDiscount: false,
  withDonation: false,
  endDate: new Date(JAN_5_2027),
  additionalPeriods: [
    { beginDate: JAN_5_2027, endDate: '2028-01-05T10:00:00+01:00' },
  ],
}
const base = {
  membership,
  endDate: JAN_5_2027,
  notified: true,
  optOut: false,
  baseline,
  baselineMarked: false,
}

describe('classify', () => {
  it('regular 240.– AutoPay member renewing in 2027 → prepare', () => {
    expect(classify(base)).toEqual({ action: 'prepare' })
  })
  it('renewal exactly at 01.01.2027 00:00 is 2027', () => {
    expect(
      classify({ ...base, endDate: '2027-01-01T00:00:00+01:00' }).action,
    ).toBe('prepare')
    expect(
      classify({ ...base, endDate: '2026-12-31T23:59:59+01:00' }).action,
    ).toBe('skip')
  })
  it.each([
    [{ endDate: DEC_20_2026 }, /renews before 01.01.2027/],
    [{ endDate: null }, /no membership period/],
    [{ optOut: true }, /opt-out/],
    [{ notified: false }, /no notice sent/],
    [{ baseline: false }, /no AutoPay suggestion/],
    [{ baselineMarked: true }, /already prepared/],
    [{ baseline: { ...baseline, userId: 'u2' } }, /another user/],
    [
      { baseline: { ...baseline, withDiscount: true, total: 16000 } },
      /reduced/,
    ],
    [
      { baseline: { ...baseline, withDonation: true, total: 30000 } },
      /donation/,
    ],
    [{ baseline: { ...baseline, total: 22200 } }, /not the regular 24000/],
    [{ autoPayNoticeSent: true }, /AutoPay notice with 240.– already sent/],
  ])('skips %o', (over, reason) => {
    expect(classify({ ...base, ...over })).toEqual({
      action: 'skip',
      reason: expect.stringMatching(reason),
    })
  })
  it('opt-out wins over everything else', () => {
    expect(classify({ ...base, optOut: true, notified: false }).reason).toMatch(
      /opt-out/,
    )
  })
})

describe('checkAfterInsert', () => {
  const after = { ...baseline, pledgeId: 'pl_new', total: 26000 }
  it('ok when AutoPay uses the new pledge at 260.– with the same periods', () => {
    expect(
      checkAfterInsert({ membership, baseline, after, newPledgeId: 'pl_new' }),
    ).toEqual([])
  })
  it('reports every deviation', () => {
    expect(
      checkAfterInsert({
        membership,
        baseline,
        after: {
          ...after,
          pledgeId: 'pl_old',
          total: 24000,
          endDate: new Date(DEC_20_2026),
          additionalPeriods: [],
        },
        newPledgeId: 'pl_new',
      }),
    ).toEqual([
      'AutoPay does not use the new pledge',
      'AutoPay total 24000',
      'period end changed',
      'next period changed',
    ])
    expect(
      checkAfterInsert({
        membership,
        baseline,
        after: false,
        newPledgeId: 'x',
      }),
    ).toEqual(['no AutoPay suggestion after insert'])
  })
})

describe('parseOptOutUserIds', () => {
  const U1 = '3f2504e0-4f89-41d3-9a0c-0305e82c3301'
  const U2 = '9b2c1a7e-1234-4abc-8def-0123456789ab'
  it('reads ids with an optional header', () => {
    expect(
      parseOptOutUserIds(`userId\n${U1}\n${U2.toUpperCase()},x\n`),
    ).toEqual({
      ids: [U1, U2],
      header: 'userId',
    })
  })
  it('aborts on unparsable lines and broken first ids', () => {
    expect(() => parseOptOutUserIds(`${U1}\nfoo@bar.ch`)).toThrow(/line 2/)
    expect(() => parseOptOutUserIds(`${U1.slice(0, 30)}\n${U2}`)).toThrow(
      /line 1/,
    )
  })
})
