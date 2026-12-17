/**
 * Price change 2027 – migrate Jahres-Abo subscriptions (Project R) from 240.– to 260.–
 *
 * Members on the opt-out list keep 240.–. Renewals until 31.12.2026 keep paying
 * 240.– via the transition coupon (20.– off once), from 01.01.2027 260.–.
 * Renewals before 01.01.2027 are skipped (the notice only covered 2027 renewals).
 * Finish apply by 23.12.: the renewal notice (7 days ahead, amount frozen when
 * Stripe sends invoice.upcoming) must already show 260.– for 01.01. renewals.
 *
 * Steps: plan (read-only) → review CSV → apply --plan <file> → verify --plan <file>.
 * Details and safety notes: price-change-2027-migrate-lib.ts
 *
 * USAGE (from this directory; keys fall back to STRIPE_SECRET_KEY_* from apps/api/.env)
 *   node --env-file=../../../../apps/api/.env price-change-2027-migrate-yearly.ts plan --opt-out users.csv [--live]
 *   node --env-file=../../../../apps/api/.env price-change-2027-migrate-yearly.ts apply --plan <plan.json> [--live]
 *   node --env-file=../../../../apps/api/.env price-change-2027-migrate-yearly.ts verify --plan <plan.json> [--live]
 *   DATABASE_URL (SELECT only): notice mailLog – only notified members are migrated
 *   test mode without notices in the DB: plan --ignore-notices (refused with --live)
 *   options: --out <dir> (default ~/price-change-2027-migration), --concurrency 8, --limit <n>,
 *            --no-opt-out (test mode only, refused with --live)
 */
import { run } from './price-change-2027-migrate-lib.ts'

run({
  name: 'yearly',
  company: 'PROJECT_R',
  envKeys: ['PROJECT_R_STRIPE_API_KEY', 'STRIPE_SECRET_KEY_PROJECT_R'],
  newLookupKey: 'ABO',
  oldAmount: 240_00,
  newAmount: 260_00,
  interval: 'year',
  transitionAmountOff: 20_00,
  optOut: true,
  liveConfirmation: 'PREISE 2027 JAHRES-ABO LIVE',
  noticeMailType: 'price_change_2027_yearly_notice',
  // the yearly notice only went to renewals from 01.01.2027
  expectTransition: false,
  // legacy yearly members got the same notice; their price changes via AutoPay
  legacyMembershipTypes: ['ABO', 'ABO_GIVE_MONTHS'],
}).catch((e) => {
  console.error(e)
  process.exit(1)
})
