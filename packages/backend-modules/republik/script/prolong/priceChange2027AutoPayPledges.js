#!/usr/bin/env node
/**
 * Price change 2027 – legacy yearly ABO (AutoPay charges the latest pledge's total)
 *
 * Inserts one marked PROLONG pledge per membership (payload.priceChange2027,
 * one option linked to the membership, no payment, no periods):
 *   prepare  regular 240.–, got the notice, renews from 01.01.2027 → 26000
 *   keep     opt-out with regular 240.– (ABO or ABO_GIVE_MONTHS, any date,
 *            card or not) → 24000; manual prolong then also shows 240.–;
 *            an unpaid 260.– pledge (late opt-out) is replaced
 *            (republik-crowdfundings/lib/priceChange2027KeepPrice.js)
 * Reduced and donation members keep their pledge. Unpaid marked pledges are
 * hidden in User.pledges and not counted in CrowdfundingStatus.money.
 *
 *   plan      read-only (suggest runs in a rolled-back transaction)
 *   apply     --plan <file>: per membership one transaction, re-check, insert,
 *             AutoPay/latest pledge must use the new pledge, else rollback
 *   verify    --plan <file>
 *   rollback  --plan <file> | --all: deletes marked pledges without
 *             payment/periods (stop the AutoPay scheduler first)
 *
 * Deadline: AutoPay notice goes out 1–10 days before renewal → apply by 21.12.
 * Prepare skips renewals before 01.01.2027 and members whose AutoPay notice
 * (240.–) is already sent → run again in January.
 *
 *   node script/prolong/priceChange2027AutoPayPledges.js plan --opt-out users.csv
 *   … apply|verify|rollback --plan <plan.json>
 *   options: --out <dir>, --concurrency 4, --limit <n>, --max-plan-age-hours 24,
 *            --no-opt-out, --ignore-notices (not on production)
 *
 * Production runs are done by a person only (never by an AI agent).
 */
require('@orbiting/backend-modules-env').config()
const PgDb = require('@orbiting/backend-modules-base/lib/PgDb')
const Promise = require('bluebird')
const fs = require('fs')
const os = require('os')
const path = require('path')
const readline = require('readline/promises')

const {
  suggest,
} = require('@orbiting/backend-modules-republik-crowdfundings/lib/AutoPay')
const {
  MARKER,
  IS_PRODUCTION,
  OLD_TOTAL,
  NEW_TOTAL,
  KIND_NEW_PRICE,
  KIND_KEEP_PRICE,
  classify,
  checkAfterInsert,
  checkKeepAfterInsert,
  parseOptOutUserIds,
} = require('../../lib/priceChange2027/autoPayPledges')

const NOTICE_MAIL_TYPE = 'price_change_2027_yearly_notice'
// only ABO is charged by AutoPay (lib/scheduler/owners.js charging job:
// ABO / BENEFACTOR_ABO); ABO_GIVE_MONTHS renew via manual prolong
// ABO_GIVE_MONTHS: no AutoPay, renews by hand → only opt-outs (keep-price)
const MEMBERSHIP_TYPES = ['ABO', 'ABO_GIVE_MONTHS']
const AUTOPAY_NOTICE = 'membership_owner_autopay_notice'
const PLAN_KIND = 'price-change-2027-autopay-pledges-plan'
const CONFIRM_APPLY = 'PREISE 2027 AUTOPAY PLEDGES'
const CONFIRM_ROLLBACK = 'PREISE 2027 AUTOPAY PLEDGES ROLLBACK'

// ---------------------------------------------------------------- cli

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
if (!['plan', 'apply', 'verify', 'rollback'].includes(mode)) {
  fail(
    'Usage: priceChange2027AutoPayPledges.js plan|apply|verify|rollback [--plan file] [--opt-out users.csv | --no-opt-out] [--out dir] [--concurrency 4] [--limit n]',
  )
}
const args = {
  out:
    option('--out') || path.join(os.homedir(), 'price-change-2027-migration'),
  plan: option('--plan'),
  optOutFile: option('--opt-out'),
  noOptOut: argv.includes('--no-opt-out'),
  ignoreNotices: argv.includes('--ignore-notices'),
  concurrency: Number(option('--concurrency') || 4),
  limit: option('--limit') ? Number(option('--limit')) : undefined,
  maxPlanAgeHours: Number(option('--max-plan-age-hours') || 24),
  all: argv.includes('--all'),
}
if (
  !Number.isInteger(args.concurrency) ||
  args.concurrency < 1 ||
  args.concurrency > 8
)
  fail('--concurrency must be an integer between 1 and 8')
if (
  args.limit !== undefined &&
  (!Number.isInteger(args.limit) || args.limit < 1)
)
  fail('--limit must be a positive integer')
if (!(args.maxPlanAgeHours > 0)) fail('--max-plan-age-hours must be > 0')
if (mode !== 'plan' && !args.plan && !(mode === 'rollback' && args.all))
  fail(`${mode} needs --plan <file>${mode === 'rollback' ? ' or --all' : ''}`)

// ---------------------------------------------------------------- helpers

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-')
const iso = (d) => (d ? new Date(d).toISOString() : '')

function writeOutputs(base, json, rows) {
  fs.mkdirSync(args.out, { recursive: true })
  const jsonFile = path.join(args.out, `${base}.json`)
  const csvFile = path.join(args.out, `${base}.csv`)
  fs.writeFileSync(jsonFile, JSON.stringify(json, null, 2))
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))]
  const esc = (v) => {
    const s = v === undefined || v === null ? '' : String(v)
    const safe = /^[=+\-@]/.test(s) ? `'${s}` : s
    return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
  }
  fs.writeFileSync(
    csvFile,
    [
      cols.join(','),
      ...rows.map((r) => cols.map((c) => esc(r[c])).join(',')),
    ].join('\n') + '\n',
  )
  return { jsonFile, csvFile }
}

function summarize(rows) {
  const counts = new Map()
  for (const r of rows) {
    const key = r.reason ? `${r.action} – ${r.reason}` : r.action
    counts.set(key, (counts.get(key) || 0) + 1)
  }
  for (const [key, n] of [...counts].sort((a, b) => b[1] - a[1]))
    console.log(`  ${String(n).padStart(6)}  ${key}`)
}

async function confirm(phrase, pgdb) {
  const db = await pgdb.queryOneField('SELECT current_database()')
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  })
  const answer = await rl.question(
    `Database "${db}". This CHANGES pledges.\nType "${phrase}" to continue: `,
  )
  rl.close()
  if (answer.trim() !== phrase) fail('Not confirmed – aborting.')
}

// AutoPay.suggest inside a transaction that is always rolled back
async function suggestReadOnly(pgdb, membershipId, fn) {
  const txn = await pgdb.transactionBegin()
  try {
    return fn ? await fn(txn, membershipId) : await suggest(membershipId, txn)
  } finally {
    await txn.transactionRollback()
  }
}

const isMarked = (pledge) => !!pledge?.payload?.[MARKER]
const PLANNED = ['prepare', 'keep']

/**
 * Latest SUCCESSFUL pledge of the membership (same lookup as AutoPay.suggest,
 * no card needed), in the shape classify/prolongTemplate expect.
 */
/**
 * replaceNewPrice: an unpaid 260.– pledge of this script is skipped
 * (replacePledgeId) – a late opt-out gets the 240.– pledge instead.
 */
async function latestPledge(db, membershipId, replaceNewPrice = false) {
  const membership = await db.public.memberships.findOne({ id: membershipId })
  if (!membership) return false
  const linked = await db.public.pledgeOptions.find({
    or: [
      { membershipId },
      membership.pledgeId && { pledgeId: membership.pledgeId },
    ].filter(Boolean),
  })
  if (!linked.length) return false
  const pledges = await db.public.pledges.find(
    { id: linked.map((o) => o.pledgeId), status: 'SUCCESSFUL' },
    { orderBy: { createdAt: 'DESC' }, limit: 2 },
  )
  let pledge = pledges[0]
  let replacePledgeId
  if (
    replaceNewPrice &&
    pledge?.payload?.[MARKER]?.kind === KIND_NEW_PRICE &&
    !(await db.public.pledgePayments.count({ pledgeId: pledge.id })) &&
    !(await db.public.membershipPeriods.count({ pledgeId: pledge.id }))
  ) {
    replacePledgeId = pledge.id
    pledge = pledges[1]
  }
  if (!pledge) return false
  const options = await db.public.pledgeOptions.count({
    pledgeId: pledge.id,
    'amount >=': 1,
  })
  const pkg = await db.public.packages.findOne({ id: pledge.packageId })
  return {
    pledgeId: pledge.id,
    userId: pledge.userId,
    membershipId,
    companyId: pkg.companyId,
    // several items: AutoPay charges the membership item's price (lib/AutoPay.js)
    total: options > 1 ? OLD_TOTAL : pledge.total,
    withDiscount: options === 1 && pledge.donation < 0,
    withDonation: options === 1 && pledge.donation > 0,
    replacePledgeId,
  }
}

/**
 * AutoPay.suggest result; pledge with several items: AutoPay charges the
 * membership item's price and ignores the donation → regular.
 */
async function suggestBaseline(db, membershipId) {
  const s = await suggest(membershipId, db)
  if (!s) return s
  const options = await db.public.pledgeOptions.count({
    pledgeId: s.pledgeId,
    'amount >=': 1,
  })
  return options > 1 ? { ...s, withDiscount: false, withDonation: false } : s
}

function loadPlan() {
  const p = JSON.parse(fs.readFileSync(args.plan, 'utf8'))
  if (p.kind !== PLAN_KIND) fail(`${args.plan} is not an AutoPay pledge plan`)
  return p
}

// ---------------------------------------------------------------- plan

async function plan(pgdb) {
  if ((args.noOptOut || args.ignoreNotices) && IS_PRODUCTION)
    fail('--no-opt-out / --ignore-notices are not allowed on production')
  if (!args.optOutFile && !args.noOptOut)
    fail('--opt-out <file> required (or --no-opt-out outside production)')
  let optOutIds = new Set()
  if (args.optOutFile) {
    try {
      const { ids, header } = parseOptOutUserIds(
        fs.readFileSync(args.optOutFile, 'utf8'),
      )
      if (ids.length === 0)
        fail(`opt-out file ${args.optOutFile} contains no user ids`)
      optOutIds = new Set(ids)
      console.log(
        `opt-out file: ${ids.length} user ids${
          header ? ` (header skipped: ${header.slice(0, 80)})` : ''
        }`,
      )
    } catch (e) {
      fail(e.message)
    }
  }

  const sent = await pgdb.queryOneField(
    `SELECT count(*)::int FROM public."mailLog" WHERE type = :type AND status IN ('SENT', 'SCHEDULED')`,
    { type: NOTICE_MAIL_TYPE },
  )
  if (!sent && !args.ignoreNotices)
    fail(`no sent ${NOTICE_MAIL_TYPE} mails in mailLog – wrong database?`)

  // the notice script logs by email ("userId" is NULL) → match by email or user id
  const candidates = await pgdb.query(
    `WITH notified AS (
       SELECT DISTINCT COALESCE(u1.id, u2.id) AS "userId"
         FROM public."mailLog" ml
         LEFT JOIN public.users u1 ON u1.id = ml."userId"
         LEFT JOIN public.users u2 ON lower(u2.email) = lower(ml.email)
        WHERE ml.type = :type AND ml.status IN ('SENT', 'SCHEDULED')
     )
     SELECT m.id AS "membershipId", m."userId", m."autoPay", mt.name AS "membershipType",
            e."endDate",
            EXISTS (SELECT 1 FROM notified n WHERE n."userId" = m."userId") AS notified,
            -- AutoPay notice (1–10 days ahead, quotes the amount) already sent for this renewal
            EXISTS (SELECT 1 FROM public."mailLog" an
                    WHERE an.type = :autopayNotice AND an."userId" = m."userId"
                      AND an.status IN ('SENT', 'SCHEDULED')
                      AND an."createdAt" >= e."endDate" - interval '14 days') AS "autoPayNoticeSent"
       FROM public.memberships m
       JOIN public."membershipTypes" mt ON mt.id = m."membershipTypeId"
       CROSS JOIN LATERAL (SELECT max(mp."endDate") AS "endDate" FROM public."membershipPeriods" mp
                            WHERE mp."membershipId" = m.id) e
      WHERE m.active = true AND m.renew = true AND mt.name::text = ANY(:types::text[])
      ORDER BY m."sequenceNumber"
      ${args.limit ? 'LIMIT :limit' : ''}`,
    {
      type: NOTICE_MAIL_TYPE,
      types: MEMBERSHIP_TYPES,
      limit: args.limit,
      autopayNotice: AUTOPAY_NOTICE,
    },
  )
  console.log(
    `${sent} notice mails sent; ${
      candidates.length
    } active, renewing ${MEMBERSHIP_TYPES.join(
      '/',
    )} memberships – asking AutoPay.suggest`,
  )

  let done = 0
  const entries = await Promise.map(
    candidates,
    async (c) => {
      let baseline = null
      let baselinePledge = null
      let error
      const optOut = optOutIds.has(c.userId)
      try {
        baseline = optOut
          ? await latestPledge(pgdb, c.membershipId, true)
          : await suggestReadOnly(pgdb, c.membershipId, suggestBaseline)
        if (baseline)
          baselinePledge = await pgdb.public.pledges.findOne({
            id: baseline.pledgeId,
          })
      } catch (e) {
        error = e.message
      }
      const cls = error
        ? { action: 'skip', reason: `suggest failed: ${error}` }
        : !optOut && c.membershipType !== 'ABO'
        ? { action: 'skip', reason: `${c.membershipType}: no AutoPay` }
        : classify({
            membership: c,
            endDate: c.endDate,
            notified: c.notified || args.ignoreNotices,
            optOut,
            baseline,
            baselineMarked: isMarked(baselinePledge),
            autoPayNoticeSent: c.autoPayNoticeSent,
          })
      // the PROLONG template must resolve too (otherwise apply would fail)
      let templateError
      if (cls.action === 'prepare' || cls.action === 'keep') {
        const txn = await pgdb.transactionBegin()
        try {
          await prolongTemplate(txn, baseline)
        } catch (e) {
          templateError = e.message
        } finally {
          await txn.transactionRollback()
        }
      }
      if (++done % 500 === 0) console.log(`  … ${done}/${candidates.length}`)
      return {
        membershipId: c.membershipId,
        userId: c.userId,
        membershipType: c.membershipType,
        autoPayFlag: c.autoPay,
        endDate: iso(c.endDate),
        action: templateError ? 'skip' : cls.action,
        reason: templateError ? `template: ${templateError}` : cls.reason,
        baselinePledgeId: baseline ? baseline.pledgeId : '',
        replacePledgeId: (baseline && baseline.replacePledgeId) || '',
        baselineTotal: baseline ? baseline.total : '',
        companyId: baseline ? baseline.companyId : '',
      }
    },
    { concurrency: args.concurrency },
  )

  const result = {
    kind: PLAN_KIND,
    createdAt: new Date().toISOString(),
    database: await pgdb.queryOneField('SELECT current_database()'),
    noticeMailType: NOTICE_MAIL_TYPE,
    noticeMailsSent: sent,
    optOut: args.optOutFile
      ? { file: path.resolve(args.optOutFile), userIds: optOutIds.size }
      : null,
    limit: args.limit || null,
    entries,
  }
  const files = writeOutputs(`autopay-pledges-plan-${stamp()}`, result, entries)
  console.log(`plan: ${entries.length} memberships`)
  summarize(entries)
  for (const action of ['prepare', 'keep']) {
    const list = entries.filter((e) => e.action === action)
    console.log(
      `  → ${action} ${list.length} (AutoPay flag on: ${
        list.filter((e) => e.autoPayFlag).length
      }, off: ${list.filter((e) => !e.autoPayFlag).length})`,
    )
  }
  console.log(`plan: ${files.jsonFile}\n      ${files.csvFile}`)
  console.log(`next: review the CSV, then apply --plan ${files.jsonFile}`)
}

// ---------------------------------------------------------------- apply

async function prolongTemplate(txn, baseline) {
  const pkgs = await txn.public.packages.find({
    name: 'PROLONG',
    companyId: baseline.companyId,
  })
  if (pkgs.length !== 1)
    throw new Error(
      `${pkgs.length} PROLONG packages for company ${baseline.companyId}`,
    )
  const rewardIds = await txn.queryOneColumn(
    `SELECT DISTINCT pko."rewardId"
       FROM public."pledgeOptions" plo
       JOIN public."packageOptions" pko ON pko.id = plo."templateId"
       JOIN public.rewards r ON r.id = pko."rewardId" AND r.type = 'MembershipType'
      WHERE plo."pledgeId" = :pledgeId AND plo.amount >= 1
        AND (plo."membershipId" = :membershipId OR plo."membershipId" IS NULL)`,
    { pledgeId: baseline.pledgeId, membershipId: baseline.membershipId },
  )
  if (rewardIds.length !== 1)
    throw new Error(
      `${rewardIds.length} membership rewards on the AutoPay pledge`,
    )
  const templates = await txn.public.packageOptions.find({
    packageId: pkgs[0].id,
    rewardId: rewardIds[0],
  })
  if (templates.length !== 1)
    throw new Error(
      `${templates.length} PROLONG options for reward ${rewardIds[0]}`,
    )
  // a pot option would count the payment as pot money (membershipPot.js)
  if (templates[0].potPledgeOptionId || templates[0].accessGranted)
    throw new Error(
      `PROLONG option ${templates[0].id} is a pot / access-granted option`,
    )
  const membershipTypes = await txn.public.membershipTypes.find({
    rewardId: rewardIds[0],
  })
  const periods = [...new Set(membershipTypes.map((mt) => mt.defaultPeriods))]
  if (periods.length !== 1)
    throw new Error(
      `no unique membership type default periods for reward ${rewardIds[0]}`,
    )
  const membershipType = { defaultPeriods: periods[0] }
  return { package_: pkgs[0], template: templates[0], membershipType }
}

async function prepareOne(pgdb, entry, optOutIds) {
  const row = {
    membershipId: entry.membershipId,
    userId: entry.userId,
    action: '',
    reason: '',
    pledgeId: '',
  }
  const txn = await pgdb.transactionBegin()
  try {
    // serialize with other runs of this script for the same membership
    await txn.query(
      'SELECT id FROM public.memberships WHERE id = :id FOR UPDATE',
      { id: entry.membershipId },
    )
    const membership = await txn.public.memberships.findOne({
      id: entry.membershipId,
    })
    const optOut = optOutIds.has(membership.userId)
    const suggestBefore = await suggestBaseline(txn, entry.membershipId)
    const baseline = optOut
      ? await latestPledge(txn, entry.membershipId, true)
      : suggestBefore
    const baselinePledge =
      baseline && (await txn.public.pledges.findOne({ id: baseline.pledgeId }))
    const endDate = await txn.queryOneField(
      'SELECT max("endDate") FROM public."membershipPeriods" WHERE "membershipId" = :id',
      { id: entry.membershipId },
    )
    if (isMarked(baselinePledge)) {
      await txn.transactionRollback()
      return {
        ...row,
        action: 'skip',
        reason: 'already prepared',
        pledgeId: baselinePledge.id,
      }
    }
    const cls = classify({
      membership,
      endDate,
      notified: true, // from the plan
      optOut,
      baseline,
      baselineMarked: false,
      autoPayNoticeSent: await txn.queryOneField(
        `SELECT EXISTS (SELECT 1 FROM public."mailLog" an
            WHERE an.type = :autopayNotice AND an."userId" = :userId
              AND an.status IN ('SENT', 'SCHEDULED')
              AND an."createdAt" >= :endDate::timestamptz - interval '14 days')`,
        { autopayNotice: AUTOPAY_NOTICE, userId: membership.userId, endDate },
      ),
    })
    if (
      cls.action !== entry.action ||
      !membership.active ||
      !membership.renew ||
      baseline.pledgeId !== entry.baselinePledgeId
    ) {
      await txn.transactionRollback()
      return {
        ...row,
        action: 'skip',
        reason: `changed since plan (${
          cls.reason ||
          (cls.action !== entry.action
            ? `now ${cls.action}`
            : baseline.pledgeId !== entry.baselinePledgeId
            ? 'other pledge'
            : 'membership not active/renewing')
        })`,
      }
    }

    const { package_, template, membershipType } = await prolongTemplate(
      txn,
      baseline,
    )
    const keep = cls.action === 'keep'
    // late opt-out: replace the unpaid 260.– pledge (locked, re-checked)
    if (keep && baseline.replacePledgeId) {
      const ids = await txn.queryOneColumn(
        `SELECT p.id FROM public.pledges p
          WHERE p.id = :id AND p.payload -> '${MARKER}' ->> 'kind' = :kind
            AND NOT EXISTS (SELECT 1 FROM public."pledgePayments" pp WHERE pp."pledgeId" = p.id)
            AND NOT EXISTS (SELECT 1 FROM public."membershipPeriods" mp WHERE mp."pledgeId" = p.id)
          FOR UPDATE`,
        { id: baseline.replacePledgeId, kind: KIND_NEW_PRICE },
      )
      if (ids.length !== 1) throw new Error('260.– pledge paid meanwhile')
      await txn.public.pledgeOptions.delete({ pledgeId: ids[0] })
      await txn.public.pledges.delete({ id: ids[0] })
    }
    const total = keep ? OLD_TOTAL : NEW_TOTAL
    const now = new Date()
    const pledge = await txn.public.pledges.insertAndGet({
      userId: membership.userId,
      packageId: package_.id,
      total,
      donation: 0,
      status: 'SUCCESSFUL',
      sendConfirmMail: false,
      payload: {
        [MARKER]: {
          kind: keep ? KIND_KEEP_PRICE : KIND_NEW_PRICE,
          membershipId: membership.id,
          previousPledgeId: baseline.pledgeId,
          previousTotal: baseline.total,
          createdAt: now.toISOString(),
        },
      },
    })
    await txn.public.pledgeOptions.insert({
      pledgeId: pledge.id,
      templateId: template.id,
      membershipId: membership.id,
      amount: 1,
      periods: membershipType.defaultPeriods,
      price: total,
      total,
      vat: template.vat,
      potPledgeOptionId: template.potPledgeOptionId,
      accessGranted: template.accessGranted,
    })

    const after = await suggest(entry.membershipId, txn)
    const problems = keep
      ? checkKeepAfterInsert({
          membership,
          newPledgeId: pledge.id,
          pledgeAfter: await latestPledge(txn, entry.membershipId),
          suggestBefore,
          suggestAfter: after,
        })
      : checkAfterInsert({
          membership,
          baseline,
          after,
          newPledgeId: pledge.id,
        })
    if (problems.length > 0) {
      await txn.transactionRollback()
      return {
        ...row,
        action: 'error',
        reason: `rolled back: ${problems.join('; ')}`,
      }
    }
    await txn.transactionCommit()
    return {
      ...row,
      action: keep ? 'kept' : 'prepared',
      pledgeId: pledge.id,
    }
  } catch (e) {
    await txn.transactionRollback().catch(() => {})
    return { ...row, action: 'error', reason: e.message }
  }
}

async function apply(pgdb) {
  const p = loadPlan()
  const ageHours = (Date.now() - Date.parse(p.createdAt)) / 3_600_000
  if (ageHours > args.maxPlanAgeHours)
    fail(
      `plan is ${ageHours.toFixed(1)} h old (max ${
        args.maxPlanAgeHours
      }) – create a new plan`,
    )
  const db = await pgdb.queryOneField('SELECT current_database()')
  if (db !== p.database)
    fail(`plan was made on database "${p.database}", this is "${db}"`)
  // the opt-out file is read again: a member added since the plan is still skipped
  let optOutIds = new Set()
  if (p.optOut)
    optOutIds = new Set(
      parseOptOutUserIds(fs.readFileSync(p.optOut.file, 'utf8')).ids,
    )

  const todo = p.entries.filter((e) => PLANNED.includes(e.action))
  console.log(`apply: ${todo.length} memberships from ${args.plan}`)
  await confirm(CONFIRM_APPLY, pgdb)

  const base = `autopay-pledges-apply-${stamp()}`
  fs.mkdirSync(args.out, { recursive: true })
  const progressFile = path.join(args.out, `${base}.progress.jsonl`)
  console.log(`progress: ${progressFile}`)
  let done = 0
  const rows = await Promise.map(
    todo,
    async (entry) => {
      const r = await prepareOne(pgdb, entry, optOutIds)
      fs.appendFileSync(progressFile, JSON.stringify(r) + '\n')
      if (++done % 500 === 0) console.log(`  … ${done}/${todo.length}`)
      return r
    },
    { concurrency: args.concurrency },
  )
  const files = writeOutputs(base, { plan: args.plan, rows }, rows)
  console.log('apply done')
  summarize(rows)
  console.log(`result: ${files.csvFile}\nnext: verify --plan ${args.plan}`)
}

// ---------------------------------------------------------------- verify

async function verify(pgdb) {
  const p = loadPlan()
  const todo = p.entries.filter((e) => PLANNED.includes(e.action))
  console.log(`verify: ${todo.length} planned memberships`)
  const rows = await Promise.map(
    todo,
    async (entry) => {
      const row = {
        membershipId: entry.membershipId,
        userId: entry.userId,
        action: 'ok',
        reason: '',
        total: '',
      }
      try {
        const keep = entry.action === 'keep'
        const expected = keep ? OLD_TOTAL : NEW_TOTAL
        const s = keep
          ? await latestPledge(pgdb, entry.membershipId)
          : await suggestReadOnly(pgdb, entry.membershipId)
        if (!s)
          return {
            ...row,
            action: 'mismatch',
            reason: keep ? 'no pledge' : 'no AutoPay suggestion',
          }
        const pledge = await pgdb.public.pledges.findOne({ id: s.pledgeId })
        const paid = await pgdb.public.pledgePayments.count({
          pledgeId: s.pledgeId,
        })
        const r = { ...row, total: s.total, paid: paid > 0 }
        if (!isMarked(pledge))
          return {
            ...r,
            action: 'not prepared',
            reason: `${keep ? 'latest' : 'AutoPay'} pledge ${s.pledgeId}`,
          }
        if (s.total !== expected)
          return { ...r, action: 'mismatch', reason: 'total' }
        return r
      } catch (e) {
        return { ...row, action: 'error', reason: e.message }
      }
    },
    { concurrency: args.concurrency },
  )
  const files = writeOutputs(
    `autopay-pledges-verify-${stamp()}`,
    { plan: args.plan, rows },
    rows,
  )
  console.log('verify done')
  summarize(rows)
  console.log(`result: ${files.csvFile}`)
}

// ---------------------------------------------------------------- rollback

async function rollback(pgdb) {
  // --all: every unpaid marked pledge (e.g. the plan file is lost)
  const p = args.all ? null : loadPlan()
  const ids = p
    ? p.entries
        .filter((e) => PLANNED.includes(e.action))
        .map((e) => e.membershipId)
    : null
  const pledges = await pgdb.query(
    `SELECT p.id, p.payload -> '${MARKER}' ->> 'membershipId' AS "membershipId",
            EXISTS (SELECT 1 FROM public."pledgePayments" pp WHERE pp."pledgeId" = p.id) AS paid
       FROM public.pledges p
      WHERE (p.payload -> '${MARKER}' ->> 'membershipId') ${
      ids ? '= ANY(:ids::text[])' : 'IS NOT NULL'
    }`,
    { ids },
  )
  const db = await pgdb.queryOneField('SELECT current_database()')
  if (p && db !== p.database)
    fail(`plan was made on database "${p.database}", this is "${db}"`)
  const deletable = pledges.filter((x) => !x.paid)
  console.log(
    `rollback: ${pledges.length} marked pledges for ${
      ids ? `${ids.length} planned memberships` : 'all memberships'
    }, ${deletable.length} without payment (deleted), ${
      pledges.length - deletable.length
    } paid (kept)`,
  )
  if (deletable.length === 0) return
  await confirm(CONFIRM_ROLLBACK, pgdb)
  const txn = await pgdb.transactionBegin()
  try {
    // re-checked inside the transaction (locked): a pledge AutoPay has paid
    // or extended in the meantime is never deleted (payments and periods
    // would be deleted by ON DELETE CASCADE)
    const pledgeIds = await txn.queryOneColumn(
      `SELECT p.id FROM public.pledges p
        WHERE p.id = ANY(:ids::uuid[])
          AND (p.payload ->> '${MARKER}') IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM public."pledgePayments" pp WHERE pp."pledgeId" = p.id)
          AND NOT EXISTS (SELECT 1 FROM public."membershipPeriods" mp WHERE mp."pledgeId" = p.id)
        FOR UPDATE`,
      { ids: deletable.map((x) => x.id) },
    )
    const opts = pledgeIds.length
      ? await txn.public.pledgeOptions.delete({ pledgeId: pledgeIds })
      : 0
    const pls = pledgeIds.length
      ? await txn.public.pledges.delete({ id: pledgeIds })
      : 0
    await txn.transactionCommit()
    console.log(
      `deleted ${pls} pledges, ${opts} pledge options (${
        deletable.length - pledgeIds.length
      } paid in the meantime – kept)`,
    )
  } catch (e) {
    await txn.transactionRollback()
    throw e
  }
  writeOutputs(
    `autopay-pledges-rollback-${stamp()}`,
    { plan: args.plan, pledges },
    pledges,
  )
}

// ---------------------------------------------------------------- run

PgDb.connect()
  .then(async (pgdb) => {
    try {
      if (mode === 'plan') await plan(pgdb)
      if (mode === 'apply') await apply(pgdb)
      if (mode === 'verify') await verify(pgdb)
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
