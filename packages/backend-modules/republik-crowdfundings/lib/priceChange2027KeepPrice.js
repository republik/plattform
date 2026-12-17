/**
 * Price change 2027: opt-out members keep 240.– on manual prolong.
 * Marker: a SUCCESSFUL pledge with payload.priceChange2027.kind 'keep-price'
 * for the membership (republik/script/prolong/priceChange2027AutoPayPledges.js).
 */
const OLD_PRICE = 24000
const NEW_PRICE = 26000

/** ids of the given memberships that keep 240.– */
async function keepPriceMembershipIds(pgdb, membershipIds) {
  if (!membershipIds.length) return new Set()
  const ids = await pgdb.queryOneColumn(
    `SELECT DISTINCT p.payload -> 'priceChange2027' ->> 'membershipId'
       FROM public.pledges p
      WHERE p.status = 'SUCCESSFUL'
        AND p.payload -> 'priceChange2027' ->> 'kind' = 'keep-price'
        AND p.payload -> 'priceChange2027' ->> 'membershipId' = ANY(:ids::text[])`,
    { ids: membershipIds },
  )
  return new Set(ids)
}

/** pure: price for a PROLONG ABO option of a keep-price membership, else null */
function keepPrice({ packageName, packageOption, membership }) {
  return packageName === 'PROLONG' &&
    membership?.keepPrice2027 &&
    packageOption.reward?.type === 'MembershipType' &&
    packageOption.membershipType?.name === 'ABO' &&
    packageOption.price === NEW_PRICE
    ? OLD_PRICE
    : null
}

module.exports = { OLD_PRICE, NEW_PRICE, keepPriceMembershipIds, keepPrice }
