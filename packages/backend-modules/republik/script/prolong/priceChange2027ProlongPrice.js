#!/usr/bin/env node
/**
 * Price change 2027 – manual prolong (legacy ABO): PROLONG option 240.– → 260.–
 *
 * Manual renewals (/angebote?package=PROLONG) pay packageOptions.price of the
 * PROLONG option (CustomPackages.evaluate; submitPledge only accepts that price
 * unless the option allows a userPrice). This script changes that price for
 * the ABO option(s) of PROLONG packages from 24000 to 26000. Existing pledges
 * keep their own price (pledgeOptions.price).
 *
 * Run on 01.01.2027 right after midnight (apply refuses earlier). Renewals by
 * hand between midnight and the run still pay 240.–.
 * The AutoPay pledges (priceChange2027AutoPayPledges.js) don't depend on it.
 *
 *   plan      read-only: lists the PROLONG options and what would change
 *   apply     changes 24000 → 26000 (typed confirmation), writes a result file
 *   rollback  --result <apply.json>: back to 24000 (only options still at 26000)
 *
 *   node script/prolong/priceChange2027ProlongPrice.js plan
 *   node script/prolong/priceChange2027ProlongPrice.js apply
 *   node script/prolong/priceChange2027ProlongPrice.js rollback --result <apply.json>
 *   options: --out <dir> (default ~/price-change-2027-migration)
 *
 * Production runs are done by a person only (never by an AI agent).
 */
require('@orbiting/backend-modules-env').config()
const PgDb = require('@orbiting/backend-modules-base/lib/PgDb')
const fs = require('fs')
const os = require('os')
const path = require('path')
const readline = require('readline/promises')

const {
  OLD_TOTAL,
  NEW_TOTAL,
  RENEWAL_FROM,
} = require('../../lib/priceChange2027/autoPayPledges')

const MEMBERSHIP_TYPE = 'ABO'
const CONFIRM_APPLY = 'PREISE 2027 PROLONG 260'
const CONFIRM_ROLLBACK = 'PREISE 2027 PROLONG ROLLBACK 240'

const argv = process.argv.slice(2)
const option = (name) => {
  const i = argv.indexOf(name)
  return i >= 0 ? argv[i + 1] : undefined
}
const fail = (message) => {
  console.error(message)
  process.exit(1)
}
const mode = argv[0]
if (!['plan', 'apply', 'rollback'].includes(mode))
  fail(
    'Usage: priceChange2027ProlongPrice.js plan|apply|rollback [--result apply.json] [--out dir]',
  )
const out =
  option('--out') || path.join(os.homedir(), 'price-change-2027-migration')
const resultFile = option('--result')
if (mode === 'rollback' && !resultFile)
  fail('rollback needs --result <apply.json>')

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-')

async function confirm(pgdb, phrase) {
  const db = await pgdb.queryOneField('SELECT current_database()')
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  })
  const answer = await rl.question(
    `Database "${db}". This CHANGES the PROLONG price.\nType "${phrase}" to continue: `,
  )
  rl.close()
  if (answer.trim() !== phrase) fail('Not confirmed – aborting.')
}

// all options of PROLONG packages, with reward / membership type
async function prolongOptions(pgdb) {
  return pgdb.query(
    `SELECT pko.id, pko.price, pko."userPrice", pko."minUserPrice", pko."disabledAt",
            pkg.id AS "packageId", pkg."companyId", c.name AS company,
            r.type AS "rewardType", mt.name AS "membershipType"
       FROM public."packageOptions" pko
       JOIN public.packages pkg ON pkg.id = pko."packageId"
       JOIN public.companies c ON c.id = pkg."companyId"
       LEFT JOIN public.rewards r ON r.id = pko."rewardId"
       LEFT JOIN public."membershipTypes" mt ON mt."rewardId" = pko."rewardId"
      WHERE pkg.name = 'PROLONG'
      ORDER BY c.name, mt.name`,
  )
}

function show(options) {
  for (const o of options)
    console.log(
      `  ${o.id}  ${String(o.company).padEnd(10)} ${String(
        o.membershipType || o.rewardType || '-',
      ).padEnd(16)} price ${o.price}${
        o.userPrice ? ` userPrice (min ${o.minUserPrice})` : ''
      }${
        o.disabledAt
          ? ` disabledAt ${new Date(o.disabledAt).toISOString()}`
          : ''
      }`,
    )
}

const isTarget = (o) =>
  o.membershipType === MEMBERSHIP_TYPE &&
  (!o.disabledAt || new Date(o.disabledAt) > new Date())

async function plan(pgdb) {
  const options = await prolongOptions(pgdb)
  console.log(`PROLONG options (${options.length}):`)
  show(options)
  const targets = options.filter(isTarget)
  // one row per option (several membership types can share a reward)
  const todo = [
    ...new Map(
      targets.filter((o) => o.price === OLD_TOTAL).map((o) => [o.id, o]),
    ).values(),
  ]
  const done = targets.filter((o) => o.price === NEW_TOTAL)
  const other = targets.filter(
    (o) => o.price !== OLD_TOTAL && o.price !== NEW_TOTAL,
  )
  console.log(
    `${MEMBERSHIP_TYPE} options: ${todo.length} at ${OLD_TOTAL} (→ ${NEW_TOTAL}), ${done.length} already at ${NEW_TOTAL}, ${other.length} other price`,
  )
  if (other.length)
    fail('unexpected price on an ABO PROLONG option – check before apply')
  return todo
}

async function apply(pgdb) {
  if (new Date() < RENEWAL_FROM)
    fail(
      `apply only from ${RENEWAL_FROM.toISOString()} (01.01.2027 00:00 Europe/Zurich)`,
    )
  const todo = await plan(pgdb)
  if (todo.length === 0) return console.log('nothing to do')
  await confirm(pgdb, CONFIRM_APPLY)
  const txn = await pgdb.transactionBegin()
  try {
    const ids = await txn.queryOneColumn(
      `UPDATE public."packageOptions" SET price = :newPrice, "updatedAt" = now()
        WHERE id = ANY(:ids::uuid[]) AND price = :oldPrice
        RETURNING id`,
      { ids: todo.map((o) => o.id), newPrice: NEW_TOTAL, oldPrice: OLD_TOTAL },
    )
    if (ids.length !== todo.length)
      throw new Error(
        `updated ${ids.length} of ${todo.length} options – rolled back`,
      )
    await txn.transactionCommit()
    fs.mkdirSync(out, { recursive: true })
    const file = path.join(out, `prolong-price-apply-${stamp()}.json`)
    fs.writeFileSync(
      file,
      JSON.stringify(
        {
          kind: 'price-change-2027-prolong-price',
          database: await pgdb.queryOneField('SELECT current_database()'),
          at: new Date().toISOString(),
          options: todo.map((o) => ({
            id: o.id,
            from: OLD_TOTAL,
            to: NEW_TOTAL,
          })),
        },
        null,
        2,
      ),
    )
    console.log(
      `updated ${ids.length} option(s) to ${NEW_TOTAL}\nresult: ${file}`,
    )
    show(await prolongOptions(pgdb))
  } catch (e) {
    await txn.transactionRollback()
    throw e
  }
}

async function rollback(pgdb) {
  const r = JSON.parse(fs.readFileSync(resultFile, 'utf8'))
  if (r.kind !== 'price-change-2027-prolong-price')
    fail(`${resultFile} is not a prolong price result`)
  const db = await pgdb.queryOneField('SELECT current_database()')
  if (db !== r.database)
    fail(`result is from database "${r.database}", this is "${db}"`)
  const ids = r.options.map((o) => o.id)
  console.log(`rollback ${ids.length} option(s) ${NEW_TOTAL} → ${OLD_TOTAL}`)
  await confirm(pgdb, CONFIRM_ROLLBACK)
  const updated = await pgdb.queryOneColumn(
    `UPDATE public."packageOptions" SET price = :oldPrice, "updatedAt" = now()
      WHERE id = ANY(:ids::uuid[]) AND price = :newPrice
      RETURNING id`,
    { ids, newPrice: NEW_TOTAL, oldPrice: OLD_TOTAL },
  )
  console.log(`rolled back ${updated.length} option(s)`)
  show(await prolongOptions(pgdb))
}

PgDb.connect()
  .then(async (pgdb) => {
    try {
      if (mode === 'plan') await plan(pgdb)
      if (mode === 'apply') await apply(pgdb)
      if (mode === 'rollback') await rollback(pgdb)
    } finally {
      await pgdb.close()
    }
  })
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
