/**
 * Price change 2027 – manual prolong (legacy ABO): PROLONG option 240.– → 260.–
 *
 * Switched automatically by the API job 'price-change-2027:prolong-price'
 * (apps/api/workers/priceChange2027.js, every 5 minutes) right after
 * 01.01.2027 00:00 Europe/Zurich. The job only acts inside a short window,
 * so a manual rollback afterwards (script/prolong/priceChange2027ProlongPrice.js)
 * is not undone by it. Existing pledges keep their own price
 * (pledgeOptions.price).
 */
const { OLD_TOTAL, NEW_TOTAL, RENEWAL_FROM } = require('./autoPayPledges')

const MEMBERSHIP_TYPE = 'ABO'
// the job switches only until then (retries for a few hours after midnight)
const SWITCH_UNTIL = new Date('2027-01-01T12:00:00+01:00')

/** pure: right after the window – warn if the switch did not happen */
function alertDue(now) {
  return (
    now > SWITCH_UNTIL &&
    now <= new Date(SWITCH_UNTIL.getTime() + 10 * 60 * 1000)
  )
}

/** pure: may the automatic job switch now? */
function autoSwitchDue(now) {
  return now >= RENEWAL_FROM && now <= SWITCH_UNTIL
}

// active ABO options of PROLONG packages (one row per option)
const TARGET_OPTIONS_SQL = `
  SELECT DISTINCT pko.id
    FROM public."packageOptions" pko
    JOIN public.packages pkg ON pkg.id = pko."packageId"
   WHERE pkg.name = 'PROLONG'
     AND pko."rewardId" IN (
       SELECT mt."rewardId" FROM public."membershipTypes" mt WHERE mt.name = :membershipType
     )
     AND (pko."disabledAt" IS NULL OR pko."disabledAt" > now())`

async function listProlongOptions(pgdb) {
  return pgdb.query(
    `SELECT pko.id, pko.price, pko."userPrice", pko."minUserPrice", pko."disabledAt",
            c.name AS company, r.type AS "rewardType",
            (SELECT string_agg(mt.name::text, '/') FROM public."membershipTypes" mt
              WHERE mt."rewardId" = pko."rewardId") AS "membershipTypes",
            pko.id IN (${TARGET_OPTIONS_SQL}) AS target
       FROM public."packageOptions" pko
       JOIN public.packages pkg ON pkg.id = pko."packageId"
       JOIN public.companies c ON c.id = pkg."companyId"
       LEFT JOIN public.rewards r ON r.id = pko."rewardId"
      WHERE pkg.name = 'PROLONG'
      ORDER BY company, "membershipTypes"`,
    { membershipType: MEMBERSHIP_TYPE },
  )
}

/**
 * 24000 → 26000 on the target options, in one transaction. Idempotent: only
 * options still at 24000 change. Returns the changed option ids.
 */
async function switchProlongPrice(pgdb) {
  const txn = await pgdb.transactionBegin()
  try {
    const ids = await txn.queryOneColumn(
      `UPDATE public."packageOptions" SET price = :newPrice, "updatedAt" = now()
        WHERE price = :oldPrice AND id IN (${TARGET_OPTIONS_SQL})
        RETURNING id`,
      {
        newPrice: NEW_TOTAL,
        oldPrice: OLD_TOTAL,
        membershipType: MEMBERSHIP_TYPE,
      },
    )
    await txn.transactionCommit()
    return ids
  } catch (e) {
    await txn.transactionRollback()
    throw e
  }
}

/** target options still at 24000 */
async function countUnswitched(pgdb) {
  return pgdb.queryOneField(
    `SELECT count(*)::int FROM public."packageOptions"
      WHERE price = :oldPrice AND id IN (${TARGET_OPTIONS_SQL})`,
    { oldPrice: OLD_TOTAL, membershipType: MEMBERSHIP_TYPE },
  )
}

module.exports = {
  autoSwitchDue,
  alertDue,
  countUnswitched,
  listProlongOptions,
  switchProlongPrice,
}
