/**
 * Recipient segments for the price change 2027 notices (read-only SELECT).
 *
 * The filters are the ones of query 3 in
 * packages/backend-modules/payments/scripts/price-change-2027-affected-users.sql
 * – keep both in sync when changing the rules.
 *
 *   yearly:  Stripe YEARLY_SUBSCRIPTION (240.– regular / 222.– Einstieg) and
 *            legacy ABO / ABO_GIVE_MONTHS without donation or reduction,
 *            next renewal on/after 01.01.2027
 *   monthly: Stripe MONTHLY_SUBSCRIPTION on the old 22.– price paying 22.– or
 *            11.–, and legacy MONTHLY_ABO with a Stripe subscription, a current
 *            period and a pledge total of 22.– / 11.–
 *
 * Recipient is the member (users.email of the subscription / membership).
 */

const SEGMENT_SQL = `
WITH params AS (
  -- no time literal here, pogi treats colon + digits as a named param
  SELECT make_timestamptz(2027, 1, 1, 0, 0, 0, 'Europe/Zurich') AS cutoff
),
latest_invoice AS (
  SELECT DISTINCT ON (i."subscriptionId")
    i.*,
    count(*) OVER (PARTITION BY i."subscriptionId") AS invoice_count
  FROM payments.invoices i
  WHERE i."status" <> 'void'
  ORDER BY i."subscriptionId", i."periodStart" DESC, i."createdAt" DESC
),
stripe_affected AS (
  SELECT
    'stripe'::text AS system,
    CASE s."type" WHEN 'MONTHLY_SUBSCRIPTION' THEN 'monthly' ELSE 'yearly' END AS billing_interval,
    s."userId" AS user_id,
    CASE WHEN li."totalDiscountAmount" = 0 THEN 'regular'
       WHEN s."metadata"->>'discountName' IN ('Frühlingskampagne 2026', 'Herbst 26 Rabatt', 'Zurück zur Republik') THEN 'campaign'
       ELSE 'einstieg' END AS segment,
    s."currentPeriodEnd" AS next_renewal
  FROM payments.subscriptions s
  CROSS JOIN params p
  JOIN latest_invoice li ON li."subscriptionId" = s."id"
  WHERE s."provider" = 'STRIPE'
    AND s."status" IN ('active', 'trialing', 'past_due')
    AND s."type" IN ('YEARLY_SUBSCRIPTION', 'MONTHLY_SUBSCRIPTION')
    AND COALESCE(s."cancelAtPeriodEnd", false) = false
    AND s."cancelAt" IS NULL
    -- belt and braces: no open upgrade (registering one already sets
    -- cancel_at_period_end on this subscription, see UpgradeService)
    AND NOT EXISTS (
      SELECT 1 FROM payments.subscription_upgrades su
      WHERE su.subscription_id = s."id"
        AND su.status IN ('initialized', 'pending', 'registered', 'processing')
    )
    -- yearly: next renewal in 2027+; monthly: every active one renews in Jan 2027 at the latest
  AND (s."type" = 'MONTHLY_SUBSCRIPTION' OR (s."currentPeriodEnd" >= p.cutoff
       AND s."currentPeriodEnd" < make_timestamptz(2028, 1, 1, 0, 0, 0, 'Europe/Zurich')))  -- yearly: next renewal in 2027 only
    AND NOT COALESCE(s."metadata", '{}'::jsonb) ? 'republik.reduced-price-reason'
    AND jsonb_array_length(li."items") = 1
    AND (
         (s."type" = 'YEARLY_SUBSCRIPTION'  AND li."totalBeforeDiscount" = 24000)
      OR (s."type" = 'MONTHLY_SUBSCRIPTION' AND li."totalBeforeDiscount" = 2200)
    )
    AND (
         li."totalDiscountAmount" = 0                                   -- pays 240.– / 22.–
         -- monthly: pays 11.– on the old 22.– price (Einstieg; new-price
         -- Einstieg 24 − 13 = 11 is excluded by the 2200 list-price check)
      OR (s."type" = 'MONTHLY_SUBSCRIPTION' AND li."totalDiscountAmount" = 1100)
         -- yearly: Einstieg 222.– (once-coupon → only on the first invoice)
      OR (
           s."type" = 'YEARLY_SUBSCRIPTION'
       AND li.invoice_count = 1
       AND li."totalDiscountAmount" = 1800
       AND (s."metadata"->>'discountName' IS NULL
            OR s."metadata"->>'discountName' ILIKE '%einstieg%')
      )
         -- yearly: one-off campaign coupons on the first invoice (all
         -- duration "once", checked in Stripe on 02.12.2026) → full price at renewal
      OR (
           s."type" = 'YEARLY_SUBSCRIPTION'
       AND li.invoice_count = 1
       AND s."metadata"->>'discountName' IN ('Frühlingskampagne 2026', 'Herbst 26 Rabatt', 'Zurück zur Republik')
      )
    )
),
autopay_pledge AS (
  -- the pledge AutoPay.suggest uses: latest SUCCESSFUL pledge linked to the
  -- membership (pledgeOptions.membershipId) or to its original pledge
  SELECT DISTINCT ON (m."id")
    m."id" AS membership_id,
    pl."id" AS pledge_id
  FROM public.memberships m
  JOIN public."pledgeOptions" po
    ON po."membershipId" = m."id" OR po."pledgeId" = m."pledgeId"
  JOIN public.pledges pl
    ON pl."id" = po."pledgeId" AND pl."status" = 'SUCCESSFUL'
  ORDER BY m."id", pl."createdAt" DESC
),
latest_period AS (
  SELECT DISTINCT ON (mp."membershipId")
    mp."membershipId", mp."endDate", mp."pledgeId"
  FROM public."membershipPeriods" mp
  ORDER BY mp."membershipId", mp."endDate" DESC
),
legacy_affected AS (
  SELECT
    'legacy'::text AS system,
    CASE mt."name" WHEN 'MONTHLY_ABO' THEN 'monthly' ELSE 'yearly' END AS billing_interval,
    m."userId" AS user_id,
    'regular'::text AS segment,
    lp."endDate" AS next_renewal
  FROM public.memberships m
  CROSS JOIN params p
  JOIN public."membershipTypes" mt ON mt."id" = m."membershipTypeId"
  JOIN latest_period lp            ON lp."membershipId" = m."id"
  LEFT JOIN autopay_pledge ap          ON ap.membership_id = m."id"
  -- yearly: classify by the pledge AutoPay charges (falls back to the latest
  -- period's pledge); monthly is billed by Stripe → latest period's pledge
  JOIN public.pledges pl           ON pl."id" = CASE
         WHEN mt."name" = 'MONTHLY_ABO' THEN lp."pledgeId"
         ELSE COALESCE(ap.pledge_id, lp."pledgeId")
       END
  WHERE m."active" = true
    AND m."renew"  = true
    AND mt."name" IN ('ABO', 'ABO_GIVE_MONTHS', 'MONTHLY_ABO')
    -- yearly: next renewal in 2027+; monthly: every active one renews in Jan 2027 at the latest
  AND (
       (mt."name" <> 'MONTHLY_ABO'
        AND lp."endDate" >= p.cutoff
        AND lp."endDate" < make_timestamptz(2028, 1, 1, 0, 0, 0, 'Europe/Zurich'))  -- yearly: next renewal in 2027 only
       -- monthly: only if the latest period is current (stale periods = membership
       -- still flagged active but no longer billed, e.g. ended 2022)
    OR (mt."name" = 'MONTHLY_ABO'
        AND m."subscriptionId" IS NOT NULL               -- legacy monthly = Stripe subscription
        AND lp."endDate" + m."graceInterval" >= now())  -- incl. grace period (payment retrying)
  )
    AND CASE
          -- legacy monthly: pledge total 22.– (regular) or 11.– (Einstieg)
          WHEN mt."name" = 'MONTHLY_ABO' THEN pl."total" IN (2200, 1100)
          -- yearly: regular = no donation, no reduction
          ELSE pl."donation" = 0
        END
),
affected AS (
  SELECT * FROM stripe_affected
  UNION ALL
  SELECT * FROM legacy_affected
)
SELECT
  lower(u."email")                       AS email,
  count(*)                               AS subscriptions,
  array_agg(DISTINCT a.system)           AS systems
FROM affected a
JOIN public.users u ON u."id" = a.user_id
WHERE a.billing_interval = :interval
  AND u."email" IS NOT NULL
GROUP BY lower(u."email")
ORDER BY 1
`

const INTERVALS = ['yearly', 'monthly']

/**
 * @returns {Promise<{ email: string, subscriptions: number, systems: string[] }[]>}
 */
const getSegment = async (pgdb, interval) => {
  if (!INTERVALS.includes(interval)) {
    throw new Error(
      `Unknown interval "${interval}", use one of ${INTERVALS.join(', ')}`,
    )
  }
  return pgdb.query(SEGMENT_SQL, { interval })
}

module.exports = { getSegment, INTERVALS }
