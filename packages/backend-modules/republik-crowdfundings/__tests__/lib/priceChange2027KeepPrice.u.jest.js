const { keepPrice } = require('../../lib/priceChange2027KeepPrice')

const option = {
  price: 26000,
  reward: { type: 'MembershipType' },
  membershipType: { name: 'ABO' },
}
const membership = { keepPrice2027: true }

describe('keepPrice', () => {
  it('PROLONG ABO at 260.– for a keep-price membership → 240.–', () => {
    expect(
      keepPrice({ packageName: 'PROLONG', packageOption: option, membership }),
    ).toBe(24000)
  })
  it.each([
    ['other package', { packageName: 'ABO' }],
    ['membership without marker', { membership: { keepPrice2027: false } }],
    ['no membership', { membership: undefined }],
    [
      'benefactor',
      {
        packageOption: {
          ...option,
          membershipType: { name: 'BENEFACTOR_ABO' },
        },
      },
    ],
    ['still 240.–', { packageOption: { ...option, price: 24000 } }],
    ['goodie', { packageOption: { ...option, reward: { type: 'Goodie' } } }],
  ])('null for %s', (_, over) => {
    expect(
      keepPrice({
        packageName: 'PROLONG',
        packageOption: option,
        membership,
        ...over,
      }),
    ).toBeNull()
  })
})
