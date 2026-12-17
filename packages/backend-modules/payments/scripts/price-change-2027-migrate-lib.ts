/**
 * Price change 2027 – shared logic for migrating existing Stripe subscriptions
 * to the new prices. Entry points:
 *   price-change-2027-migrate-monthly.ts  (Republik, 22.– → 24.–, no opt-out)
 *   price-change-2027-migrate-yearly.ts   (Project R, 240.– → 260.–, opt-out list)
 *
 * Every subscription on the old price is moved to the new price with
 * proration_behavior 'none': the current period stays paid, the NEXT invoice
 * uses the new price. If that next invoice is still in 2026, the
 * transition coupon («Alter Beitrag bis 31.12.», once, 2.– / 20.– off – the
 * coupon behind the promotion code PREIS2026) is attached, so a renewal in
 * December still costs 22.– / 240.–. Renewals from 01.01.2027 pay 24.– / 260.–.
 * One run therefore covers everything, independent of the run date.
 *
 * THREE STEPS (each writes JSON + CSV into --out, default ~/price-change-2027-migration)
 *   plan    read-only. Lists all subscriptions on the old price, classifies them
 *           and previews the next invoice with the new price (createPreview).
 *   apply   --plan <file>. Re-checks every planned subscription against Stripe
 *           (classification, discounts, a fresh preview) and migrates it (in
 *           parallel batches, --concurrency, default 8). Every result is
 *           appended to a .progress.jsonl right away (crash-safe).
 *           Idempotent: already migrated subscriptions are skipped.
 *   verify  --plan <file>. Re-reads every planned subscription and previews its
 *           next invoice: new price, marker, expected amount and discount.
 *
 * ONLY NOTIFIED MEMBERS: a subscription is migrated only if its member got the
 * price change notice (public."mailLog", type price_change_2027_<monthly|yearly>_notice,
 * SENT/SCHEDULED, matched by user id or email). Needs DATABASE_URL (SELECT only).
 *
 * The plan also writes «…-notified-not-migrated.csv»: notice recipients who
 * would keep the old price (review before apply).
 *
 * SKIPPED (reason in the report): no notice sent, not active, cancelling, managed by a schedule,
 * additional items (recurring donation), reduced membership, U30 («Angebot für
 * Junge», keeps 99.– / 9.–), any discount that still applies to the next invoice
 * (manual review), opt-out (yearly only), renewal before 01.01.2027 (yearly only:
 * the yearly notice only covered renewals from 01.01.2027).
 *
 * SAFETY
 *   - Live keys only with --live; apply on live additionally needs the typed
 *     confirmation phrase. Every Stripe response is checked against the mode.
 *   - apply only touches subscriptions from the reviewed plan, and only if
 *     they still classify the same way (otherwise «changed since plan»).
 *   - Plans older than --max-plan-age-hours (default 24) are refused.
 *   - Live runs are done by a person only (never by an AI agent).
 */
import Stripe from 'stripe'
import { PgDb } from 'pogi'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'

const STRIPE_API_VERSION = '2025-08-27.basil'
export const RENEWAL_FROM = Math.floor(
  Date.parse('2027-01-01T00:00:00+01:00') / 1000,
)
export const MARKER = 'price_change_2027'
const CAMPAIGN = 'price-change-2027'
const TRANSITION_PROMO_CODE = 'PREIS2026'
const MIGRATABLE_STATUSES: string[] = ['active', 'trialing', 'past_due']

export type CompanyName = 'PROJECT_R' | 'REPUBLIK'

export type MigrationConfig = {
  name: 'monthly' | 'yearly'
  company: CompanyName
  envKeys: string[]
  newLookupKey: string
  oldAmount: number
  newAmount: number
  interval: 'month' | 'year'
  transitionAmountOff: number
  optOut: boolean
  liveConfirmation: string
  // mailLog type of the price change notice: only notified members are migrated
  noticeMailType: string
  // old price ids that must be found (e.g. the legacy plan id MONTHLY_ABO)
  requiredOldPriceIds?: string[]
  // the notice only covered renewals from 01.01.2027: skip transition entries
  expectTransition: boolean
  // notice recipients with an active legacy membership of these types are
  // handled outside this script (AutoPay / prolong) – tagged in the report
  legacyMembershipTypes?: string[]
}

// ---------------------------------------------------------------- classification (pure)

export type SubscriptionFacts = {
  id: string
  customer: string
  status: string
  cancelAtPeriodEnd: boolean
  cancelAt: number | null
  schedule: string | null
  metadata: Record<string, string>
  items: { id: string; priceId: string; currentPeriodEnd: number }[]
  // coupons attached to the subscription (subscription level)
  coupons: {
    id: string
    name: string | null
    campaign?: string
    discountId?: string
  }[]
}

export type Classification =
  | {
      action: 'migrate'
      itemId: string
      nextRenewal: number
      transition: boolean
    }
  | { action: 'skip'; reason: string; nextRenewal?: number }

export function isU30Coupon(c: { name: string | null; campaign?: string }) {
  return c.name === 'Angebot für Junge' || /^U30/i.test(c.campaign ?? '')
}

export function classify(
  sub: SubscriptionFacts,
  ctx: {
    oldPriceIds: Set<string>
    newPriceId: string
    optOutCustomers: Set<string>
    notifiedCustomers: Set<string>
    // false (yearly): the notice only covered renewals from 01.01.2027
    allowTransition: boolean
  },
): Classification {
  const item = sub.items.find((i) => ctx.oldPriceIds.has(i.priceId))
  if (!item) {
    return sub.items.some((i) => i.priceId === ctx.newPriceId)
      ? { action: 'skip', reason: 'already on new price' }
      : { action: 'skip', reason: 'not on old price' }
  }
  const nextRenewal = item.currentPeriodEnd
  const skip = (reason: string): Classification => ({
    action: 'skip',
    reason,
    nextRenewal,
  })

  if (!MIGRATABLE_STATUSES.includes(sub.status))
    return skip(`status ${sub.status}`)
  if (ctx.optOutCustomers.has(sub.customer)) return skip('opt-out')
  if (sub.cancelAtPeriodEnd || sub.cancelAt) return skip('cancelling')
  if (sub.schedule) return skip('managed by schedule')
  if (sub.items.length > 1)
    return skip('additional items (recurring donation?)')
  if (sub.metadata['republik.reduced-price-reason'])
    return skip('reduced membership')
  if (sub.coupons.some(isU30Coupon)) return skip('U30 – keeps current price')
  // the price change rules as communicated: only members who got the notice
  if (!ctx.notifiedCustomers.has(sub.customer)) return skip('no notice sent')

  // other (e.g. used-up once) discounts don't block here: the plan previews the
  // next invoice and only migrates if no discount applies to it any more. The
  // transition coupon then replaces these spent discounts.
  const transition = nextRenewal < RENEWAL_FROM
  if (transition && !ctx.allowTransition)
    return skip('renews before 01.01.2027 – not covered by the notice')
  return { action: 'migrate', itemId: item.id, nextRenewal, transition }
}

/** discount the NEXT invoice must have after the migration */
export function expectedDiscount(
  config: MigrationConfig,
  nextRenewal: number,
  transitionPending: boolean,
) {
  return nextRenewal < RENEWAL_FROM && transitionPending
    ? config.transitionAmountOff
    : 0
}

// ---------------------------------------------------------------- stripe facts

/** stable key of the subscription's discounts, to detect changes since the plan */
export function discountKey(facts: Pick<SubscriptionFacts, 'coupons'>) {
  return facts.coupons
    .map((c) => `${c.discountId ?? ''}:${c.id}`)
    .sort()
    .join(' ')
}

function toFacts(sub: Stripe.Subscription): SubscriptionFacts {
  return {
    id: sub.id,
    customer: typeof sub.customer === 'string' ? sub.customer : sub.customer.id,
    status: sub.status,
    cancelAtPeriodEnd: sub.cancel_at_period_end,
    cancelAt: sub.cancel_at,
    schedule:
      typeof sub.schedule === 'string'
        ? sub.schedule
        : sub.schedule?.id ?? null,
    metadata: sub.metadata ?? {},
    items: sub.items.data.map((i) => ({
      id: i.id,
      priceId: i.price.id,
      currentPeriodEnd: i.current_period_end,
    })),
    coupons: (sub.discounts ?? [])
      .filter((d): d is Stripe.Discount => typeof d !== 'string')
      .map((d) => ({
        id: d.coupon.id,
        name: d.coupon.name,
        campaign: d.coupon.metadata?.campaign,
        discountId: d.id,
      })),
  }
}

// ---------------------------------------------------------------- cli / guards

type Args = {
  mode: 'plan' | 'apply' | 'verify'
  live: boolean
  out: string
  plan?: string
  concurrency: number
  limit?: number
  optOutFile?: string
  noOptOut: boolean
  maxPlanAgeHours: number
  ignoreNotices: boolean
}

function parseArgs(config: MigrationConfig): Args {
  const argv = process.argv.slice(2)
  const option = (name: string) => {
    const i = argv.indexOf(name)
    return i >= 0 ? argv[i + 1] : undefined
  }
  const mode = argv[0]
  if (mode !== 'plan' && mode !== 'apply' && mode !== 'verify') {
    console.error(
      `Usage: price-change-2027-migrate-${config.name}.ts plan|apply|verify [--plan file] [--live] [--out dir] [--concurrency 8] [--limit n]` +
        (config.optOut ? ' [--opt-out users.csv | --no-opt-out]' : ''),
    )
    process.exit(1)
  }
  const args: Args = {
    mode,
    live: argv.includes('--live'),
    out: option('--out') ?? join(homedir(), 'price-change-2027-migration'),
    plan: option('--plan'),
    concurrency: Number(option('--concurrency') ?? 8),
    limit: option('--limit') ? Number(option('--limit')) : undefined,
    optOutFile: option('--opt-out'),
    noOptOut: argv.includes('--no-opt-out'),
    maxPlanAgeHours: Number(option('--max-plan-age-hours') ?? 24),
    // test mode only: treat everyone as notified (no mailLog in the test DB)
    ignoreNotices: argv.includes('--ignore-notices'),
  }
  if (
    !Number.isInteger(args.concurrency) ||
    args.concurrency < 1 ||
    args.concurrency > 32
  )
    fail('--concurrency must be an integer between 1 and 32')
  if (
    args.limit !== undefined &&
    (!Number.isInteger(args.limit) || args.limit < 1)
  )
    fail('--limit must be a positive integer')
  if (!(args.maxPlanAgeHours > 0)) fail('--max-plan-age-hours must be > 0')
  if (args.ignoreNotices && args.live)
    fail('--ignore-notices is not allowed with --live')
  if (mode !== 'plan' && !args.plan) fail(`${mode} needs --plan <file>`)
  if (mode === 'plan' && config.optOut && !args.optOutFile && !args.noOptOut) {
    fail('plan needs --opt-out <users.csv> (or explicitly --no-opt-out)')
  }
  if (mode === 'plan' && config.optOut && args.noOptOut && args.live) {
    fail('--no-opt-out is not allowed with --live: pass the opt-out file')
  }
  if (mode === 'plan' && !config.optOut && args.optOutFile) {
    fail(`no opt-out for ${config.name} subscriptions`)
  }
  return args
}

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

function stripeKey(config: MigrationConfig, live: boolean): string {
  const envKey = config.envKeys.find((k) => process.env[k])
  const key = envKey && process.env[envKey]
  if (!key) fail(`${config.envKeys.join(' / ')} missing`)
  const isTest = /^(sk|rk)_test_/.test(key)
  const isLive = /^(sk|rk)_live_/.test(key)
  if (!isTest && !isLive)
    fail(`${envKey} is not a Stripe secret/restricted key`)
  if (isLive && !live)
    fail(`${envKey} is a live key. Pass --live to run against live data.`)
  if (isTest && live) fail(`--live passed but ${envKey} is a test key`)
  return key
}

function modeGuard(live: boolean) {
  return <T extends { livemode?: boolean }>(obj: T): T => {
    if (obj.livemode !== live) {
      throw new Error(
        `Refusing to continue: Stripe returned livemode=${obj.livemode}, expected ${live}`,
      )
    }
    return obj
  }
}

async function confirmLive(config: MigrationConfig) {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const answer = await rl.question(
    `You are about to CHANGE LIVE ${config.name} subscriptions (${config.company}).\nType "${config.liveConfirmation}" to continue: `,
  )
  rl.close()
  if (answer.trim() !== config.liveConfirmation)
    fail('Not confirmed – aborting.')
}

// ---------------------------------------------------------------- helpers

export async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T, i: number) => Promise<R>,
) {
  const results: R[] = new Array(items.length)
  let next = 0
  let done = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      results[i] = await fn(items[i], i)
      done++
      if (done % 100 === 0) console.log(`  … ${done}/${items.length}`)
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker))
  return results
}

const iso = (ts?: number) => (ts ? new Date(ts * 1000).toISOString() : '')
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-')

function writeOutputs(
  dir: string,
  base: string,
  json: unknown,
  rows: Record<string, unknown>[],
) {
  mkdirSync(dir, { recursive: true })
  const jsonFile = join(dir, `${base}.json`)
  const csvFile = join(dir, `${base}.csv`)
  writeFileSync(jsonFile, JSON.stringify(json, null, 2))
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))]
  const esc = (v: unknown) => {
    const s = v === undefined || v === null ? '' : String(v)
    // no formulas when opened in a spreadsheet
    const safe = /^[=+\-@]/.test(s) ? `'${s}` : s
    return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
  }
  writeFileSync(
    csvFile,
    [
      cols.join(','),
      ...rows.map((r) => cols.map((c) => esc(r[c])).join(',')),
    ].join('\n') + '\n',
  )
  return { jsonFile, csvFile }
}

function summarize(rows: { action: string; reason?: string }[]) {
  const counts = new Map<string, number>()
  for (const r of rows) {
    const key = r.reason ? `${r.action} – ${r.reason}` : r.action
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  for (const [key, n] of [...counts].sort((a, b) => b[1] - a[1]))
    console.log(`  ${String(n).padStart(6)}  ${key}`)
}

// ---------------------------------------------------------------- shared stripe lookups

/** next invoice of the subscription with the item on the new price (nothing is changed) */
async function previewNext(
  stripe: Stripe,
  guard: ReturnType<typeof modeGuard>,
  subscription: string,
  itemId: string,
  priceId: string,
) {
  const preview = guard(
    await stripe.invoices.createPreview({
      subscription,
      subscription_details: {
        items: [{ id: itemId, price: priceId }],
        proration_behavior: 'none',
      },
    }),
  )
  return {
    subtotal: preview.subtotal,
    discount: (preview.total_discount_amounts ?? []).reduce(
      (s, d) => s + d.amount,
      0,
    ),
  }
}

async function resolvePrices(
  stripe: Stripe,
  config: MigrationConfig,
  guard: ReturnType<typeof modeGuard>,
) {
  const { data } = await stripe.prices.list({
    lookup_keys: [config.newLookupKey],
    limit: 1,
  })
  const newPrice = data[0] && guard(data[0])
  if (!newPrice || newPrice.unit_amount !== config.newAmount) {
    fail(
      `lookup key ${config.newLookupKey} is not on a ${config.newAmount} price – run the switch (--to 2027) first`,
    )
  }
  if (
    newPrice.currency !== 'chf' ||
    newPrice.recurring?.interval !== config.interval ||
    (newPrice.recurring?.interval_count ?? 1) !== 1 ||
    !newPrice.active
  ) {
    fail(
      `new price ${newPrice.id} is not an active CHF price per 1 ${config.interval}`,
    )
  }
  const product =
    typeof newPrice.product === 'string'
      ? newPrice.product
      : newPrice.product.id
  const oldPrices: Stripe.Price[] = []
  for await (const p of stripe.prices.list({ product, limit: 100 })) {
    guard(p)
    if (
      p.id !== newPrice.id &&
      p.unit_amount === config.oldAmount &&
      p.currency === 'chf' &&
      p.recurring?.interval === config.interval &&
      (p.recurring?.interval_count ?? 1) === 1
    ) {
      oldPrices.push(p)
    }
  }
  if (oldPrices.length === 0)
    fail(`no old ${config.oldAmount} price on product ${product}`)
  const missing = (config.requiredOldPriceIds ?? []).filter(
    (id) => !oldPrices.some((p) => p.id === id),
  )
  if (missing.length > 0)
    fail(
      `old price(s) ${missing.join(', ')} not found among the ${
        config.oldAmount
      } prices of product ${product} – subscriptions on them would be missed`,
    )
  return { newPrice, oldPrices }
}

async function resolveTransitionCoupon(
  stripe: Stripe,
  config: MigrationConfig,
  guard: ReturnType<typeof modeGuard>,
) {
  const { data } = await stripe.promotionCodes.list({
    code: TRANSITION_PROMO_CODE,
    limit: 100,
  })
  const pc = data.map(guard).find((p) => p.metadata?.campaign === CAMPAIGN)
  const coupon = pc?.coupon
  if (
    !coupon ||
    coupon.amount_off !== config.transitionAmountOff ||
    coupon.duration !== 'once' ||
    !coupon.valid
  ) {
    fail(
      `transition coupon (promotion code ${TRANSITION_PROMO_CODE}, ${config.transitionAmountOff} off once, valid) not found – run the setup script first`,
    )
  }
  return coupon
}

/**
 * Opt-out file: one user id (uuid) per line in the first column, an optional
 * header line. Any other line that doesn't parse aborts – a silently dropped
 * row would raise the price for a member who opted out.
 */
export function parseOptOutUserIds(content: string): {
  ids: string[]
  header: string | null
} {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  const lines = content
    .replace(/^\u{FEFF}/u, '')
    .split(/\r?\n/)
    .map((line, i) => ({ line, n: i + 1 }))
    .filter(({ line }) => line.trim() !== '')
  const ids: string[] = []
  const unparsed: { line: string; n: number }[] = []
  for (const l of lines) {
    const v = l.line
      .split(/[,;\t]/)[0]
      .trim()
      .replace(/^"|"$/g, '')
    if (uuid.test(v)) ids.push(v.toLowerCase())
    else unparsed.push(l)
  }
  // a header is accepted only as the first line and if it doesn't look like a (broken) id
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

function readOptOutUserIds(file: string): string[] {
  try {
    const { ids, header } = parseOptOutUserIds(readFileSync(file, 'utf8'))
    console.log(
      `opt-out file ${file}: ${ids.length} distinct user ids${
        header === null ? '' : ` (header skipped: ${header.slice(0, 80)})`
      }`,
    )
    return ids
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e))
  }
}

async function loadOptOutCustomers(config: MigrationConfig, file: string) {
  const userIds = readOptOutUserIds(file)
  if (userIds.length === 0) fail(`opt-out file ${file} contains no user ids`)
  if (!process.env.DATABASE_URL)
    fail(
      'DATABASE_URL missing (maps opt-out user ids to Stripe customers, SELECT only)',
    )
  const pgdb = await PgDb.connect({
    connectionString: process.env.DATABASE_URL,
  })
  try {
    const rows: { userId: string; customerId: string }[] = await pgdb.query(
      `SELECT "userId", "customerId" FROM payments."stripeCustomers"
        WHERE company::text = :company AND "userId" = ANY(:userIds)
       UNION
       SELECT s."userId", s.id AS "customerId"
         FROM public."stripeCustomers" s
         JOIN public.companies c ON c.id = s."companyId"
        WHERE c.name::text = :company AND s."userId" = ANY(:userIds)`,
      { company: config.company, userIds },
    )
    const mappedUsers = new Set(rows.map((r) => r.userId))
    console.log(
      `opt-out: ${userIds.length} user ids, ${mappedUsers.size} with a ${
        config.company
      } Stripe customer (${rows.length} customers), ${
        userIds.length - mappedUsers.size
      } without`,
    )
    if (mappedUsers.size === 0)
      fail(
        'opt-out: no user id maps to a Stripe customer – check the file / DATABASE_URL',
      )
    // e.g. legacy members (AutoPay): the opt-out has to be applied there
    const unmappedUserIds = userIds.filter((id) => !mappedUsers.has(id))
    return {
      userIds: userIds.length,
      customers: rows.map((r) => r.customerId),
      unmappedUserIds,
    }
  } finally {
    await pgdb.close()
  }
}

// user id + notice status per Stripe customer (read-only). A customer counts
// as notified if its user got the notice mail (mailLog, by user id or email).
async function loadNotices(config: MigrationConfig, customerIds: string[]) {
  if (!process.env.DATABASE_URL) {
    fail('DATABASE_URL missing (SELECT only: notice mailLog + user ids)')
  }
  const pgdb = await PgDb.connect({
    connectionString: process.env.DATABASE_URL,
  })
  try {
    const [{ count }]: { count: number }[] = await pgdb.query(
      `SELECT count(*)::int AS count FROM public."mailLog"
        WHERE type = :mailType AND status IN ('SENT', 'SCHEDULED')`,
      { mailType: config.noticeMailType },
    )
    if (count === 0) {
      fail(
        `no sent ${config.noticeMailType} mails in mailLog – wrong DATABASE_URL?`,
      )
    }
    const rows: { customerId: string; userId: string; notified: boolean }[] =
      await pgdb.query(
        `WITH customers AS (
           SELECT "customerId", "userId" FROM payments."stripeCustomers"
            WHERE company::text = :company AND "customerId" = ANY(:customerIds)
           UNION
           SELECT s.id AS "customerId", s."userId"
             FROM public."stripeCustomers" s
             JOIN public.companies c ON c.id = s."companyId"
            WHERE c.name::text = :company AND s.id = ANY(:customerIds)
         )
         SELECT c."customerId", c."userId",
                EXISTS (
                  SELECT 1 FROM public."mailLog" ml
                   WHERE ml.type = :mailType
                     AND ml.status IN ('SENT', 'SCHEDULED')
                     AND (ml."userId" = c."userId" OR lower(ml.email) = lower(u.email))
                ) AS notified
           FROM customers c
           JOIN public.users u ON u.id = c."userId"`,
        {
          company: config.company,
          customerIds,
          mailType: config.noticeMailType,
        },
      )
    const byCustomer = new Map(rows.map((r) => [r.customerId, r]))
    const notified = rows.filter((r) => r.notified).length
    console.log(
      `notice ${config.noticeMailType}: ${count} mails sent; customers on the old price: ${customerIds.length}, with user ${byCustomer.size}, notified ${notified}`,
    )
    return byCustomer
  } finally {
    await pgdb.close()
  }
}

// notice recipients (read-only), with the user they belong to. The notice
// script logs by email, so the user is found by email (or user id if set).
async function loadNoticeRecipients(config: MigrationConfig) {
  const pgdb = await PgDb.connect({
    connectionString: process.env.DATABASE_URL,
  })
  try {
    const rows: {
      mailLogId: string
      userId: string | null
      legacy: boolean
    }[] = await pgdb.query(
      `WITH r AS (
         SELECT id, "userId", email FROM public."mailLog"
          WHERE type = :mailType AND status IN ('SENT', 'SCHEDULED')
       ), ru AS (
         SELECT r.id AS "mailLogId", COALESCE(u1.id, u2.id) AS "userId"
           FROM r
           LEFT JOIN public.users u1 ON u1.id = r."userId"
           LEFT JOIN public.users u2 ON lower(u2.email) = lower(r.email)
       )
       SELECT ru."mailLogId", ru."userId",
              EXISTS (
                SELECT 1 FROM public.memberships m
                  JOIN public."membershipTypes" mt ON mt.id = m."membershipTypeId"
                 WHERE m."userId" = ru."userId" AND m.active = true
                   AND mt.name::text = ANY(:legacyTypes::text[])
              ) AS legacy
         FROM ru`,
      {
        mailType: config.noticeMailType,
        legacyTypes: config.legacyMembershipTypes ?? [],
      },
    )
    return rows
  } finally {
    await pgdb.close()
  }
}

// ---------------------------------------------------------------- plan

type PlanEntry = {
  subscription: string
  customer: string
  userId?: string
  status: string
  nextRenewal: string
  action: 'migrate' | 'skip'
  reason?: string
  itemId?: string
  transition?: boolean
  coupons: string
  discountKey: string
  previewSubtotal?: number
  previewDiscount?: number
  expectedNextInvoice?: number
}

type Plan = {
  kind: 'price-change-2027-migration-plan'
  name: MigrationConfig['name']
  company: CompanyName
  live: boolean
  createdAt: string
  newPriceId: string
  oldPriceIds: string[]
  transitionCouponId: string
  optOut: {
    file: string
    userIds: number
    customers: string[]
    unmappedUserIds: string[]
  } | null
  noticeMailType: string
  notifiedCustomers: string[]
  entries: PlanEntry[]
}

async function plan(
  stripe: Stripe,
  config: MigrationConfig,
  args: Args,
  guard: ReturnType<typeof modeGuard>,
) {
  const { newPrice, oldPrices } = await resolvePrices(stripe, config, guard)
  const transitionCoupon = await resolveTransitionCoupon(stripe, config, guard)
  const optOut = args.optOutFile
    ? {
        file: args.optOutFile,
        ...(await loadOptOutCustomers(config, args.optOutFile)),
      }
    : null
  console.log(
    `[${config.company}] new price ${newPrice.id} (${
      config.newAmount
    }), old price(s) ${oldPrices
      .map((p) => p.id)
      .join(', ')}, transition coupon ${transitionCoupon.id}`,
  )

  // collect first, classify afterwards (the list is not modified while paging)
  const subs = new Map<string, Stripe.Subscription>()
  const full = () => args.limit !== undefined && subs.size >= args.limit
  for (const oldPrice of oldPrices) {
    if (full()) break
    let n = 0
    for await (const sub of stripe.subscriptions.list({
      price: oldPrice.id,
      limit: 100,
      expand: ['data.discounts'],
    })) {
      subs.set(sub.id, guard(sub))
      n++
      if (full()) break
    }
    console.log(`  old price ${oldPrice.id}: ${n} subscriptions (not canceled)`)
  }
  console.log(
    `[${config.company}] ${subs.size} subscriptions on the old price – classifying and previewing`,
  )

  const customerIds = [
    ...new Set([...subs.values()].map((s) => toFacts(s).customer)),
  ]
  const notices = args.ignoreNotices
    ? new Map(
        customerIds.map((c) => [
          c,
          { customerId: c, userId: undefined, notified: true },
        ]),
      )
    : await loadNotices(config, customerIds)
  if (args.ignoreNotices)
    console.log(
      '--ignore-notices: every customer counts as notified (test mode)',
    )
  const notifiedCustomers = [...notices.values()]
    .filter((n) => n.notified)
    .map((n) => n.customerId)

  const ctx = {
    oldPriceIds: new Set(oldPrices.map((p) => p.id)),
    newPriceId: newPrice.id,
    optOutCustomers: new Set(optOut?.customers ?? []),
    notifiedCustomers: new Set(notifiedCustomers),
    allowTransition: config.expectTransition,
  }

  const entries = await mapPool(
    [...subs.values()],
    args.concurrency,
    async (sub): Promise<PlanEntry> => {
      const facts = toFacts(sub)
      const c = classify(facts, ctx)
      const entry: PlanEntry = {
        subscription: sub.id,
        customer: facts.customer,
        status: sub.status,
        nextRenewal: iso(c.nextRenewal),
        action: c.action,
        coupons: facts.coupons.map((x) => `${x.name ?? x.id}`).join(' | '),
        discountKey: discountKey(facts),
      }
      if (c.action === 'skip') return { ...entry, reason: c.reason }

      // next invoice with the new price, inheriting all existing discounts
      try {
        const preview = await previewNext(
          stripe,
          guard,
          sub.id,
          c.itemId,
          newPrice.id,
        )
        const discount = preview.discount
        entry.previewSubtotal = preview.subtotal
        entry.previewDiscount = discount
        if (preview.subtotal !== config.newAmount) {
          return {
            ...entry,
            action: 'skip',
            reason: `preview subtotal ${preview.subtotal} ≠ ${config.newAmount} – manual review`,
          }
        }
        if (discount > 0) {
          return {
            ...entry,
            action: 'skip',
            reason: 'discount applies to next invoice – manual review',
          }
        }
      } catch (e) {
        return {
          ...entry,
          action: 'skip',
          reason: `preview failed: ${
            e instanceof Error ? e.message : String(e)
          }`,
        }
      }
      return {
        ...entry,
        itemId: c.itemId,
        transition: c.transition,
        expectedNextInvoice:
          config.newAmount - (c.transition ? config.transitionAmountOff : 0),
      }
    },
  )

  for (const e of entries) e.userId = notices.get(e.customer)?.userId

  const result: Plan = {
    kind: 'price-change-2027-migration-plan',
    name: config.name,
    company: config.company,
    live: args.live,
    createdAt: new Date().toISOString(),
    newPriceId: newPrice.id,
    oldPriceIds: oldPrices.map((p) => p.id),
    transitionCouponId: transitionCoupon.id,
    optOut,
    noticeMailType: config.noticeMailType,
    notifiedCustomers,
    entries,
  }
  const files = writeOutputs(
    args.out,
    `${config.name}-${args.live ? 'live' : 'test'}-plan-${stamp()}`,
    result,
    entries,
  )
  console.log(`[${config.company}] plan: ${entries.length} subscriptions`)
  summarize(entries)
  const migrate = entries.filter((e) => e.action === 'migrate')
  console.log(
    `  → migrate ${migrate.length}: ${
      migrate.filter((e) => e.transition).length
    } with transition coupon (next invoice ${
      config.newAmount - config.transitionAmountOff
    }), ${migrate.filter((e) => !e.transition).length} without (next invoice ${
      config.newAmount
    })`,
  )
  console.log(`plan: ${files.jsonFile}\n      ${files.csvFile}`)

  // the other direction: notice recipients who are NOT migrated (told the
  // new price, but would keep paying the old one)
  if (args.ignoreNotices || args.limit !== undefined) {
    console.log(
      'notified-not-migrated check skipped (--ignore-notices / --limit)',
    )
  } else {
    const recipients = await loadNoticeRecipients(config)
    const migratedUsers = new Set(
      migrate.map((e) => e.userId).filter((id): id is string => !!id),
    )
    const reasonsByUser = new Map<string, string[]>()
    for (const e of entries) {
      if (!e.userId || e.action === 'migrate') continue
      reasonsByUser.set(e.userId, [
        ...(reasonsByUser.get(e.userId) ?? []),
        e.reason ?? '',
      ])
    }
    const missing = recipients
      .filter((r) => !r.userId || !migratedUsers.has(r.userId))
      .map((r) => {
        const reasons = r.userId ? reasonsByUser.get(r.userId) : undefined
        // legacy members without any Stripe subscription in this plan are
        // expected here (their price changes via AutoPay / prolong)
        const legacyOnly = r.legacy && !reasons
        return {
          mailLogId: r.mailLogId,
          userId: r.userId ?? '',
          action: legacyOnly
            ? 'notified, legacy membership (outside this script)'
            : 'notified, not migrated – REVIEW',
          reason: !r.userId
            ? 'no user with the notice email (email changed?)'
            : reasons?.join(' | ') ??
              (legacyOnly
                ? 'legacy membership (AutoPay / prolong change)'
                : `no ${config.company} subscription on the old price (other price / canceled / customer not mapped)`),
        }
      })
    const check = writeOutputs(
      args.out,
      `${config.name}-${
        args.live ? 'live' : 'test'
      }-plan-${stamp()}-notified-not-migrated`,
      missing,
      missing,
    )
    console.log(
      `notified-not-migrated: ${missing.length} of ${
        recipients.length
      } notice recipients, ${
        missing.filter((m) => m.action.endsWith('REVIEW')).length
      } to review`,
    )
    summarize(missing)
    console.log(`      ${check.csvFile}`)
  }
  console.log(`next: review the CSV, then run apply --plan ${files.jsonFile}`)
}

function loadPlan(config: MigrationConfig, args: Args): Plan {
  const p = JSON.parse(readFileSync(args.plan!, 'utf8')) as Plan
  if (
    p.kind !== 'price-change-2027-migration-plan' ||
    p.name !== config.name ||
    p.company !== config.company
  ) {
    fail(`${args.plan} is not a ${config.name} migration plan`)
  }
  if (p.live !== args.live)
    fail(`plan was created with live=${p.live}, this run has live=${args.live}`)
  if (p.entries.some((e) => typeof e.discountKey !== 'string'))
    fail(
      `${args.plan} was created by an older script version – create a new plan`,
    )
  return p
}

// ---------------------------------------------------------------- apply

async function apply(
  stripe: Stripe,
  config: MigrationConfig,
  args: Args,
  guard: ReturnType<typeof modeGuard>,
) {
  const p = loadPlan(config, args)
  const ageHours = (Date.now() - Date.parse(p.createdAt)) / 3_600_000
  if (ageHours > args.maxPlanAgeHours) {
    fail(
      `plan is ${ageHours.toFixed(1)} h old (max ${
        args.maxPlanAgeHours
      }) – create a new plan`,
    )
  }
  const { newPrice } = await resolvePrices(stripe, config, guard)
  if (newPrice.id !== p.newPriceId)
    fail(`new price changed since the plan (${p.newPriceId} → ${newPrice.id})`)

  const todo = p.entries.filter((e) => e.action === 'migrate')
  console.log(
    `[${config.company}] apply: ${todo.length} subscriptions from ${args.plan}`,
  )
  if (args.live) await confirmLive(config)

  const ctx = {
    oldPriceIds: new Set(p.oldPriceIds),
    newPriceId: p.newPriceId,
    optOutCustomers: new Set(p.optOut?.customers ?? []),
    notifiedCustomers: new Set(p.notifiedCustomers),
    allowTransition: config.expectTransition,
  }

  // every result is appended right away: a crash or Ctrl-C still leaves a record
  const applyBase = `${config.name}-${
    args.live ? 'live' : 'test'
  }-apply-${stamp()}`
  mkdirSync(args.out, { recursive: true })
  const progressFile = join(args.out, `${applyBase}.progress.jsonl`)
  console.log(`progress: ${progressFile}`)

  const rows = await mapPool(todo, args.concurrency, async (entry) => {
    const result = await applyOne(entry)
    appendFileSync(progressFile, JSON.stringify(result) + '\n')
    return result
  })

  async function applyOne(entry: PlanEntry) {
    const row = {
      subscription: entry.subscription,
      customer: entry.customer,
      action: '',
      reason: '',
      transition: false,
      replacedCoupons: '',
    }
    try {
      const sub = guard(
        await stripe.subscriptions.retrieve(entry.subscription, {
          expand: ['discounts'],
        }),
      )
      const facts = toFacts(sub)
      if (
        sub.metadata?.[MARKER] === 'migrated' &&
        facts.items.some((i) => i.priceId === p.newPriceId)
      ) {
        return { ...row, action: 'skip', reason: 'already migrated' }
      }
      // fresh classification – the transition decision uses the current renewal date
      const c = classify(facts, ctx)
      if (c.action !== 'migrate' || c.itemId !== entry.itemId) {
        return {
          ...row,
          action: 'skip',
          reason: `changed since plan (${
            c.action === 'skip' ? c.reason : 'other item'
          })`,
        }
      }
      // a discount added or removed since the plan (voucher, promo code) was
      // not previewed – and the transition coupon would replace it
      if (discountKey(facts) !== entry.discountKey) {
        return {
          ...row,
          action: 'skip',
          reason: 'changed since plan (discounts)',
        }
      }
      // preview again right before the change: catches customer- or
      // item-level discounts and pending items added since the plan
      const pv = await previewNext(
        stripe,
        guard,
        sub.id,
        c.itemId,
        p.newPriceId,
      )
      if (pv.subtotal !== config.newAmount || pv.discount > 0) {
        return {
          ...row,
          action: 'skip',
          reason: `changed since plan (preview subtotal ${pv.subtotal}, discount ${pv.discount})`,
        }
      }
      const replacedCoupons = c.transition
        ? facts.coupons.map((x) => x.id).join(' ')
        : ''
      // retries (maxNetworkRetries) get an idempotency key from the SDK
      guard(
        await stripe.subscriptions.update(sub.id, {
          items: [{ id: c.itemId, price: p.newPriceId }],
          proration_behavior: 'none',
          ...(c.transition
            ? { discounts: [{ coupon: p.transitionCouponId }] }
            : {}),
          metadata: {
            [MARKER]: 'migrated',
            [`${MARKER}_old_price`]: facts.items.find((i) => i.id === c.itemId)!
              .priceId,
            [`${MARKER}_transition`]: c.transition ? 'yes' : 'no',
            [`${MARKER}_at`]: new Date().toISOString(),
            // coupons replaced by the transition coupon (for a rollback)
            ...(replacedCoupons
              ? {
                  [`${MARKER}_replaced_coupons`]: replacedCoupons.slice(0, 500),
                }
              : {}),
          },
        }),
      )
      return {
        ...row,
        action: 'migrated',
        transition: c.transition,
        replacedCoupons,
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      if (/livemode/.test(message)) throw e
      return { ...row, action: 'error', reason: message }
    }
  }

  const files = writeOutputs(
    args.out,
    applyBase,
    { plan: args.plan, rows },
    rows,
  )
  console.log(`[${config.company}] apply done`)
  summarize(rows)
  console.log(`result: ${files.csvFile}`)
  console.log(`next: verify --plan ${args.plan}`)
}

// ---------------------------------------------------------------- verify

async function verify(
  stripe: Stripe,
  config: MigrationConfig,
  args: Args,
  guard: ReturnType<typeof modeGuard>,
) {
  const p = loadPlan(config, args)
  const todo = p.entries.filter((e) => e.action === 'migrate')
  console.log(
    `[${config.company}] verify: ${todo.length} planned subscriptions`,
  )

  const rows = await mapPool(todo, args.concurrency, async (entry) => {
    const row = {
      subscription: entry.subscription,
      customer: entry.customer,
      action: 'ok',
      reason: '',
      nextRenewal: '',
      nextInvoiceSubtotal: 0,
      nextInvoiceDiscount: 0,
      expectedDiscount: 0,
    }
    try {
      const sub = guard(await stripe.subscriptions.retrieve(entry.subscription))
      const item = sub.items.data.find((i) => i.price.id === p.newPriceId)
      if (!item)
        return {
          ...row,
          action: 'not migrated',
          reason: `price ${sub.items.data.map((i) => i.price.id).join(',')}`,
        }
      if (sub.metadata?.[MARKER] !== 'migrated')
        return { ...row, action: 'mismatch', reason: 'marker missing' }
      if (sub.status === 'canceled')
        return { ...row, action: 'ok', reason: 'canceled since' }
      if (sub.cancel_at_period_end || sub.cancel_at)
        return { ...row, action: 'ok', reason: 'cancelling since' }

      const preview = guard(
        await stripe.invoices.createPreview({ subscription: sub.id }),
      )
      const discount = (preview.total_discount_amounts ?? []).reduce(
        (s, d) => s + d.amount,
        0,
      )
      const transitionPending = sub.metadata?.[`${MARKER}_transition`] === 'yes'
      const expected = expectedDiscount(
        config,
        item.current_period_end,
        transitionPending,
      )
      const result = {
        ...row,
        nextRenewal: iso(item.current_period_end),
        nextInvoiceSubtotal: preview.subtotal,
        nextInvoiceDiscount: discount,
        expectedDiscount: expected,
      }
      if (preview.subtotal !== config.newAmount)
        return { ...result, action: 'mismatch', reason: 'subtotal' }
      if (discount !== expected)
        return { ...result, action: 'mismatch', reason: 'discount' }
      return result
    } catch (e) {
      return {
        ...row,
        action: 'error',
        reason: e instanceof Error ? e.message : String(e),
      }
    }
  })

  const files = writeOutputs(
    args.out,
    `${config.name}-${args.live ? 'live' : 'test'}-verify-${stamp()}`,
    { plan: args.plan, rows },
    rows,
  )
  console.log(`[${config.company}] verify done`)
  summarize(rows)
  console.log(`result: ${files.csvFile}`)
}

// ---------------------------------------------------------------- entry

export async function run(config: MigrationConfig) {
  const args = parseArgs(config)
  const live = args.live
  const stripe = new Stripe(stripeKey(config, live), {
    apiVersion: STRIPE_API_VERSION as Stripe.LatestApiVersion,
    maxNetworkRetries: 5, // retries 429 / network errors with backoff
  })
  const guard = modeGuard(live)
  console.log(
    `${live ? '[LIVE]' : '[test]'} ${config.name} (${config.company}) – ${
      args.mode
    }`,
  )
  if (args.mode === 'plan') return plan(stripe, config, args, guard)
  if (args.mode === 'apply') return apply(stripe, config, args, guard)
  return verify(stripe, config, args, guard)
}
