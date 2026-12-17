/**
 * Price change 2027 – legacy yearly memberships (AutoPay)
 *
 * AutoPay charges `pledge.total` of the latest SUCCESSFUL pledge linked to the
 * membership (lib/AutoPay.js suggest). To move a regular member from 240.– to
 * 260.– we insert a new PROLONG pledge (total 26000, donation 0, SUCCESSFUL)
 * with one option linked to the membership – no payment, no periods. The next
 * AutoPay renewal charges 260.– and attaches payment + period to that pledge;
 * every later renewal reuses it.
 *
 * Opt-out members (keep 240.–) get a marked pledge too (kind 'keep-price',
 * total 24000, donation 0): AutoPay keeps charging 240.–, and a manual prolong
 * shows/accepts 240.– for that membership (CustomPackages evaluate +
 * submitPledge, lib/priceChange2027KeepPrice.js in republik-crowdfundings).
 * Their baseline is the latest pledge of the membership (no card needed).
 *
 * Pure selection rules (tested). The script lives in
 * script/prolong/priceChange2027AutoPayPledges.js
 */

const MARKER = 'priceChange2027'
const OLD_TOTAL = 24000
const NEW_TOTAL = 26000
// renewals from this instant pay the new price (01.01.2027 00:00 Europe/Zurich)
const RENEWAL_FROM = new Date('2027-01-01T00:00:00+01:00')
// production API env; test flags are refused there
const IS_PRODUCTION = /^https:\/\/www\.republik\.ch\/?$/.test(
  process.env.FRONTEND_BASE_URL || '',
)
const KIND_NEW_PRICE = 'autopay-price'
// = republik-crowdfundings/lib/priceChange2027KeepPrice.js
const KIND_KEEP_PRICE = 'keep-price'

/**
 * @param {object} c
 * @param {{ userId: string }} c.membership
 * @param {Date|string|null} c.endDate     end of the current (latest) period
 * @param {boolean} c.notified             got the yearly price change notice
 * @param {boolean} c.optOut               on the opt-out list (keeps 240.–)
 * @param {object|false|null} c.baseline   AutoPay.suggest() before the insert;
 *                                         for opt-outs the latest pledge of the membership
 * @param {boolean} c.baselineMarked       baseline pledge already is a price change pledge
 * @param {boolean} [c.autoPayNoticeSent]  AutoPay notice (with the old amount) already sent for this renewal
 */
function classify({
  membership,
  endDate,
  notified,
  optOut,
  baseline,
  baselineMarked,
  autoPayNoticeSent = false,
}) {
  const skip = (reason) => ({ action: 'skip', reason })
  if (!endDate) return skip('no membership period')
  if (optOut) return classifyKeep({ membership, baseline, baselineMarked })
  if (new Date(endDate) < RENEWAL_FROM)
    return skip(
      'renews before 01.01.2027 (keeps 240.– now, next run in January)',
    )
  if (!notified) return skip('no notice sent')
  if (!baseline)
    return skip('no AutoPay suggestion (no card / not prolongable)')
  if (baselineMarked) return skip('already prepared')
  if (baseline.userId !== membership.userId)
    return skip('AutoPay pledge belongs to another user')
  if (baseline.withDiscount) return skip('reduced (keeps its price)')
  if (baseline.withDonation) return skip('with donation (keeps its price)')
  if (autoPayNoticeSent)
    return skip(
      'AutoPay notice with 240.– already sent for this renewal (next run after the renewal)',
    )
  if (baseline.total !== OLD_TOTAL)
    return skip(
      `AutoPay total ${baseline.total} (not the regular ${OLD_TOTAL})`,
    )
  return { action: 'prepare' }
}

/** opt-out member: a keep-price pledge only for a regular 240.– pledge */
function classifyKeep({ membership, baseline, baselineMarked }) {
  const skip = (reason) => ({ action: 'skip', reason: `opt-out: ${reason}` })
  if (!baseline) return skip('no pledge for the membership')
  if (baselineMarked) return skip('already prepared')
  if (baseline.userId !== membership.userId)
    return skip('pledge belongs to another user')
  if (baseline.withDiscount) return skip('reduced (keeps its price)')
  if (baseline.withDonation) return skip('with donation (keeps its price)')
  if (baseline.total !== OLD_TOTAL)
    return skip(`total ${baseline.total} (not the regular ${OLD_TOTAL})`)
  return { action: 'keep' }
}

/**
 * keep-price pledge: the latest pledge of the membership must be the new one
 * (24000); if AutoPay suggests (card), it must use it with 24000 and the same
 * periods as before. Returns a list of problems.
 */
function checkKeepAfterInsert({
  membership,
  newPledgeId,
  pledgeAfter,
  suggestBefore,
  suggestAfter,
}) {
  const problems = []
  if (!pledgeAfter || pledgeAfter.pledgeId !== newPledgeId)
    problems.push('new pledge is not the latest pledge of the membership')
  else if (pledgeAfter.total !== OLD_TOTAL)
    problems.push(`pledge total ${pledgeAfter.total}`)
  if (suggestBefore && !suggestAfter)
    problems.push('AutoPay suggestion gone after insert')
  if (suggestAfter) {
    if (suggestAfter.pledgeId !== newPledgeId)
      problems.push('AutoPay does not use the new pledge')
    if (suggestAfter.total !== OLD_TOTAL)
      problems.push(`AutoPay total ${suggestAfter.total}`)
    if (suggestAfter.userId !== membership.userId)
      problems.push('AutoPay user changed')
    if (suggestAfter.withDiscount || suggestAfter.withDonation)
      problems.push('discount/donation flag set')
    if (suggestBefore)
      problems.push(
        ...checkAfterInsert({
          membership,
          baseline: suggestBefore,
          after: { ...suggestAfter, total: NEW_TOTAL },
          newPledgeId,
        }).filter((p) => /period/.test(p)),
      )
  }
  return problems
}

/** checks AutoPay.suggest() after the insert, returns a list of problems */
function checkAfterInsert({ membership, baseline, after, newPledgeId }) {
  const problems = []
  if (!after) return ['no AutoPay suggestion after insert']
  if (after.pledgeId !== newPledgeId)
    problems.push('AutoPay does not use the new pledge')
  if (after.total !== NEW_TOTAL) problems.push(`AutoPay total ${after.total}`)
  if (after.userId !== membership.userId) problems.push('AutoPay user changed')
  if (after.withDiscount || after.withDonation)
    problems.push('discount/donation flag set')
  if (
    new Date(after.endDate).getTime() !== new Date(baseline.endDate).getTime()
  )
    problems.push('period end changed')
  if (
    JSON.stringify(
      (after.additionalPeriods || []).map((p) => [
        String(p.beginDate),
        String(p.endDate),
      ]),
    ) !==
    JSON.stringify(
      (baseline.additionalPeriods || []).map((p) => [
        String(p.beginDate),
        String(p.endDate),
      ]),
    )
  )
    problems.push('next period changed')
  return problems
}

/**
 * Opt-out file: one user id (uuid) per line in the first column, an optional
 * header line. Any other line aborts (same rules as the Stripe migration in
 * payments/scripts/price-change-2027-migrate-lib.ts parseOptOutUserIds).
 */
function parseOptOutUserIds(content) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  const lines = content
    .replace(/^\u{FEFF}/u, '')
    .split(/\r?\n/)
    .map((line, i) => ({ line, n: i + 1 }))
    .filter(({ line }) => line.trim() !== '')
  const ids = []
  const unparsed = []
  for (const l of lines) {
    const v = l.line
      .split(/[,;\t]/)[0]
      .trim()
      .replace(/^"|"$/g, '')
    if (uuid.test(v)) ids.push(v.toLowerCase())
    else unparsed.push(l)
  }
  const header =
    unparsed.length === 1 &&
    unparsed[0] === lines[0] &&
    !/[0-9a-f]{6,}/i.test(lines[0].line)
      ? lines[0].line
      : null
  if (unparsed.length > 0 && header === null) {
    throw new Error(
      `opt-out file: ${
        unparsed.length
      } line(s) without a user id in the first column (line ${unparsed
        .slice(0, 5)
        .map((u) => u.n)
        .join(', ')}) – fix the file`,
    )
  }
  return { ids: [...new Set(ids)], header }
}

module.exports = {
  MARKER,
  OLD_TOTAL,
  NEW_TOTAL,
  RENEWAL_FROM,
  IS_PRODUCTION,
  KIND_NEW_PRICE,
  KIND_KEEP_PRICE,
  classify,
  checkAfterInsert,
  checkKeepAfterInsert,
  parseOptOutUserIds,
}
