#!/usr/bin/env node
/**
 * Price change 2027 – manual prolong (legacy ABO): PROLONG option 240.– → 260.–
 *
 * The switch happens AUTOMATICALLY: the API job 'price-change-2027:prolong-price'
 * (apps/api/workers/priceChange2027.js, every 5 minutes) changes the price right
 * after 01.01.2027 00:00 Europe/Zurich and posts to the IT monitor Slack channel.
 * Nobody has to be online. This script is for checking and as a fallback.
 *
 *   plan      read-only: lists the PROLONG options; the ABO option(s) the job
 *             will switch are marked with →
 *   apply     manual fallback (only from 01.01.2027 00:00): 24000 → 26000
 *   rollback  --result <apply.json> or --all: back to 24000 (options at 26000).
 *             After 01.01.2027 12:00 the job no longer switches, so a rollback
 *             is not undone by it.
 *
 *   node script/prolong/priceChange2027ProlongPrice.js plan
 *   node script/prolong/priceChange2027ProlongPrice.js apply
 *   node script/prolong/priceChange2027ProlongPrice.js rollback --all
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
const {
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
    'Usage: priceChange2027ProlongPrice.js plan|apply|rollback [--result apply.json | --all] [--out dir]',
  )
const out =
  option('--out') || path.join(os.homedir(), 'price-change-2027-migration')
const resultFile = option('--result')
if (mode === 'rollback' && !resultFile && !argv.includes('--all'))
  fail('rollback needs --result <apply.json> or --all')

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
  if (new Date() < RENEWAL_FROM)
    fail(
      'apply only from 01.01.2027 00:00 Europe/Zurich (the job switches automatically)',
    )
  await plan(pgdb)
  await confirm(pgdb, CONFIRM_APPLY)
  const ids = await switchProlongPrice(pgdb)
  fs.mkdirSync(out, { recursive: true })
  const file = path.join(out, `prolong-price-apply-${stamp()}.json`)
  fs.writeFileSync(
    file,
    JSON.stringify(
      {
        kind: 'price-change-2027-prolong-price',
        database: await pgdb.queryOneField('SELECT current_database()'),
        at: new Date().toISOString(),
        options: ids,
      },
      null,
      2,
    ),
  )
  console.log(
    `switched ${ids.length} option(s) to ${NEW_TOTAL}\nresult: ${file}`,
  )
}

async function rollback(pgdb) {
  let ids
  if (resultFile) {
    const r = JSON.parse(fs.readFileSync(resultFile, 'utf8'))
    if (r.kind !== 'price-change-2027-prolong-price')
      fail(`${resultFile} is not a prolong price result`)
    const db = await pgdb.queryOneField('SELECT current_database()')
    if (db !== r.database)
      fail(`result is from database "${r.database}", this is "${db}"`)
    ids = r.options
  } else {
    ids = (await listProlongOptions(pgdb))
      .filter((o) => o.target && o.price === NEW_TOTAL)
      .map((o) => o.id)
  }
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
