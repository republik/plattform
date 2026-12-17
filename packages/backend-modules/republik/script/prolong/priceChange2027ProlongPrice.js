#!/usr/bin/env node
/**
 * Price change 2027 – manual prolong (legacy ABO): PROLONG option 240.– → 260.–
 *
 * Switched automatically by the API job price-change-2027:prolong-price
 * (01.01.2027 00:00–12:00, Slack IT monitor).
 * This script: check / fallback / rollback.
 *
 *   plan      read-only; → marks the options the job switches
 *   apply     from 01.01.2027 (staging: --force) --confirm "PREISE 2027 PROLONG 260"
 *   rollback  --confirm "PREISE 2027 PROLONG ROLLBACK 240": ABO options at
 *             26000 → 24000 (refused 01.01. 00:00–12:00, the job switches back)
 *
 *   heroku run --app api-republik-ch --no-tty -x -- node packages/backend-modules/republik/script/prolong/priceChange2027ProlongPrice.js plan
 *
 * Production runs are done by a person only (never by an AI agent).
 */
require('@orbiting/backend-modules-env').config()
const PgDb = require('@orbiting/backend-modules-base/lib/PgDb')

const {
  IS_PRODUCTION,
  OLD_TOTAL,
  NEW_TOTAL,
  RENEWAL_FROM,
} = require('../../lib/priceChange2027/autoPayPledges')
const {
  autoSwitchDue,
  listProlongOptions,
  switchProlongPrice,
} = require('../../lib/priceChange2027/prolongPrice')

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
    'Usage: priceChange2027ProlongPrice.js plan|apply|rollback [--confirm phrase] [--force]',
  )

async function confirm(pgdb, phrase) {
  const db = await pgdb.queryOneField('SELECT current_database()')
  console.log(`database "${db}"`)
  if (option('--confirm') !== phrase)
    fail(`this changes the PROLONG price – pass --confirm "${phrase}"`)
}

async function plan(pgdb) {
  const options = await listProlongOptions(pgdb)
  console.log(`PROLONG options (${options.length}), → = switched by the job:`)
  for (const o of options)
    console.log(
      `  ${o.target ? '→' : ' '} ${o.id}  ${String(o.company).padEnd(
        10,
      )} ${String(o.membershipTypes || o.rewardType || '-').padEnd(22)} price ${
        o.price
      }${o.userPrice ? ` userPrice (min ${o.minUserPrice})` : ''}${
        o.disabledAt
          ? ` disabledAt ${new Date(o.disabledAt).toISOString()}`
          : ''
      }`,
    )
  const targets = options.filter((o) => o.target)
  const other = targets.filter(
    (o) => o.price !== OLD_TOTAL && o.price !== NEW_TOTAL,
  )
  console.log(
    `ABO options: ${
      targets.filter((o) => o.price === OLD_TOTAL).length
    } at ${OLD_TOTAL} (→ ${NEW_TOTAL}), ${
      targets.filter((o) => o.price === NEW_TOTAL).length
    } at ${NEW_TOTAL}, ${other.length} other price`,
  )
  if (targets.length === 0) fail('no active ABO PROLONG option found – check!')
  if (other.length) fail('unexpected price on an ABO PROLONG option – check!')
}

async function apply(pgdb) {
  if (argv.includes('--force') && IS_PRODUCTION)
    fail('--force is not allowed on production')
  if (new Date() < RENEWAL_FROM && !argv.includes('--force'))
    fail(
      'apply only from 01.01.2027 00:00 Europe/Zurich (the job switches automatically)',
    )
  await plan(pgdb)
  await confirm(pgdb, CONFIRM_APPLY)
  const ids = await switchProlongPrice(pgdb)
  console.log(
    `switched ${ids.length} option(s) to ${NEW_TOTAL}: ${ids.join(', ')}`,
  )
  await plan(pgdb)
}

async function rollback(pgdb) {
  if (autoSwitchDue(new Date()))
    fail(
      'the job switches back until 01.01.2027 12:00 – unschedule price-change-2027:prolong-price first',
    )
  const ids = (await listProlongOptions(pgdb))
    .filter((o) => o.target && o.price === NEW_TOTAL)
    .map((o) => o.id)
  console.log(`rollback ${ids.length} option(s) ${NEW_TOTAL} → ${OLD_TOTAL}`)
  if (ids.length === 0) return
  await confirm(pgdb, CONFIRM_ROLLBACK)
  const updated = await pgdb.queryOneColumn(
    `UPDATE public."packageOptions" SET price = :oldPrice, "updatedAt" = now()
      WHERE id = ANY(:ids::uuid[]) AND price = :newPrice
      RETURNING id`,
    { ids, newPrice: NEW_TOTAL, oldPrice: OLD_TOTAL },
  )
  console.log(`rolled back ${updated.length} option(s)`)
  await plan(pgdb)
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
