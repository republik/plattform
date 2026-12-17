/**
 * Price change 2027 – migrate Monats-Abo subscriptions (Republik) from 22.– to 24.–
 *
 * Covers every subscription on the old 22.– price (legacy MONTHLY_ABO and
 * MONTHLY_SUBSCRIPTION). No opt-out. Renewals until 31.12.2026 keep paying
 * 22.– via the transition coupon (2.– off once), from 01.01.2027 24.–.
 *
 * Steps: plan (read-only) → review CSV → apply --plan <file> → verify --plan <file>.
 * Details and safety notes: price-change-2027-migrate-lib.ts
 *
 * USAGE (from this directory; keys fall back to STRIPE_SECRET_KEY_* from apps/api/.env)
 *   node --env-file=../../../../apps/api/.env price-change-2027-migrate-monthly.ts plan [--live]
 *   node --env-file=../../../../apps/api/.env price-change-2027-migrate-monthly.ts apply --plan <plan.json> [--live]
 *   node --env-file=../../../../apps/api/.env price-change-2027-migrate-monthly.ts verify --plan <plan.json> [--live]
 *   DATABASE_URL (SELECT only): notice mailLog – only notified members are migrated
 *   test mode without notices in the DB: plan --ignore-notices (refused with --live)
 *   options: --out <dir> (default ~/price-change-2027-migration), --concurrency 8, --limit <n>
 */
import { run } from './price-change-2027-migrate-lib.ts'

run({
  name: 'monthly',
  company: 'REPUBLIK',
  envKeys: ['REPUBLIK_STRIPE_API_KEY', 'STRIPE_SECRET_KEY_REPUBLIK'],
  newLookupKey: 'MONTHLY_ABO',
  oldAmount: 22_00,
  newAmount: 24_00,
  interval: 'month',
  transitionAmountOff: 2_00,
  optOut: false,
  liveConfirmation: 'PREISE 2027 MONATS-ABO LIVE',
  noticeMailType: 'price_change_2027_monthly_notice',
  // legacy MONTHLY_ABO subscriptions are on the price with the literal id MONTHLY_ABO
  requiredOldPriceIds: ['MONTHLY_ABO'],
  expectTransition: true,
}).catch((e) => {
  console.error(e)
  process.exit(1)
})
