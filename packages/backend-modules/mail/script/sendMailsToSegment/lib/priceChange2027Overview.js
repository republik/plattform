/**
 * Price change 2027: every running Stripe subscription and active legacy
 * membership, classified as "included: …" or "excluded: …" (read-only).
 *
 * Copy of query 10 in
 * packages/backend-modules/payments/scripts/price-change-2027-affected-users.sql
 * – written independently of priceChange2027Segments.js on purpose, so the
 * review script can check that both arrive at the same recipients.
 */

const OVERVIEW_SQL = `
WITH params AS (
  SELECT make_timestamptz(2027, 1, 1, 0, 0, 0, 'Europe/Zurich') AS cutoff,
         make_timestamptz(2028, 1, 1, 0, 0, 0, 'Europe/Zurich') AS cutoff_next
),
latest_invoice AS (
  SELECT DISTINCT ON (i."subscriptionId")
    i.*,
    count(*) OVER (PARTITION BY i."subscriptionId") AS invoice_count
  FROM payments.invoices i
  WHERE i."status" <> 'void'
  ORDER BY i."subscriptionId", i."periodStart" DESC, i."createdAt" DESC
),
stripe AS (
  SELECT
    'stripe'::text AS system,
    CASE s."type" WHEN 'MONTHLY_SUBSCRIPTION' THEN 'monthly' ELSE 'yearly' END AS billing_interval,
    s."userId" AS user_id,
    CASE
      WHEN s."type" = 'BENEFACTOR_SUBSCRIPTION'                    THEN 'excluded: benefactor'
      WHEN s."cancelAtPeriodEnd" OR s."cancelAt" IS NOT NULL       THEN 'excluded: cancelling'
      WHEN EXISTS (
        SELECT 1 FROM payments.subscription_upgrades su
        WHERE su.subscription_id = s."id"
          AND su.status IN ('initialized', 'pending', 'registered', 'processing')
      )                                                             THEN 'excluded: upgrade booked'
      WHEN s."metadata" ? 'republik.reduced-price-reason'           THEN 'excluded: reduced (metadata)'
      WHEN li."id" IS NULL                                          THEN 'excluded: no invoice'
      WHEN jsonb_array_length(li."items") > 1                       THEN 'excluded: donation / extra item'
      WHEN (s."type" = 'YEARLY_SUBSCRIPTION'  AND li."totalBeforeDiscount" = 26000)
        OR (s."type" = 'MONTHLY_SUBSCRIPTION' AND li."totalBeforeDiscount" = 2400)
                                                                    THEN 'excluded: already on new price'
      WHEN (s."type" = 'YEARLY_SUBSCRIPTION'  AND li."totalBeforeDiscount" <> 24000)
        OR (s."type" = 'MONTHLY_SUBSCRIPTION' AND li."totalBeforeDiscount" <> 2200)
                                                                    THEN 'excluded: other list price'
      WHEN s."type" = 'YEARLY_SUBSCRIPTION' AND s."currentPeriodEnd" < p.cutoff
                                                                    THEN 'excluded: renews before 2027'
      WHEN s."type" = 'YEARLY_SUBSCRIPTION' AND s."currentPeriodEnd" >= p.cutoff_next
                                                                    THEN 'excluded: renews 2028 or later'
      WHEN li."totalDiscountAmount" = 0                             THEN 'included: regular'
      WHEN s."type" = 'MONTHLY_SUBSCRIPTION' AND li."totalDiscountAmount" = 1100
                                                                    THEN 'included: einstieg'
      WHEN s."type" = 'YEARLY_SUBSCRIPTION' AND li.invoice_count = 1
       AND li."totalDiscountAmount" = 1800
       AND (s."metadata"->>'discountName' IS NULL
            OR s."metadata"->>'discountName' ILIKE '%einstieg%')   THEN 'included: einstieg'
      WHEN s."type" = 'YEARLY_SUBSCRIPTION' AND li.invoice_count = 1
       AND s."metadata"->>'discountName' IN ('Frühlingskampagne 2026', 'Herbst 26 Rabatt', 'Zurück zur Republik')           THEN 'included: campaign (one-off coupon)'
      ELSE 'excluded: other discount (U30, reduced coupon, …)'
    END AS reason
  FROM payments.subscriptions s
  CROSS JOIN params p
  LEFT JOIN latest_invoice li ON li."subscriptionId" = s."id"
  WHERE s."provider" = 'STRIPE'
    AND s."status" IN ('active', 'trialing', 'past_due')
),
autopay_pledge AS (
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
legacy AS (
  SELECT
    'legacy'::text AS system,
    CASE mt."name" WHEN 'MONTHLY_ABO' THEN 'monthly' ELSE 'yearly' END AS billing_interval,
    m."userId" AS user_id,
    CASE
      WHEN mt."name" NOT IN ('ABO', 'ABO_GIVE_MONTHS', 'MONTHLY_ABO')
                                          THEN 'excluded: type ' || mt."name"
      WHEN NOT m."renew"                  THEN 'excluded: cancelling'
      -- monthly
      WHEN mt."name" = 'MONTHLY_ABO' AND m."subscriptionId" IS NULL
                                          THEN 'excluded: no Stripe subscription'
      WHEN mt."name" = 'MONTHLY_ABO' AND (lp."endDate" IS NULL
             OR lp."endDate" + m."graceInterval" < now())
                                          THEN 'excluded: stale period'
      WHEN mt."name" = 'MONTHLY_ABO' AND lpp."id" IS NULL
                                          THEN 'excluded: no pledge'
      WHEN mt."name" = 'MONTHLY_ABO' AND lpp."total" = 2200
                                          THEN 'included: regular'
      WHEN mt."name" = 'MONTHLY_ABO' AND lpp."total" = 1100
                                          THEN 'included: einstieg'
      WHEN mt."name" = 'MONTHLY_ABO' AND lpp."donation" > 0
                                          THEN 'excluded: donation'
      WHEN mt."name" = 'MONTHLY_ABO' AND lpp."donation" < 0
                                          THEN 'excluded: reduced'
      WHEN mt."name" = 'MONTHLY_ABO'      THEN 'excluded: other pledge total'
      -- yearly (pledge as AutoPay finds it, fallback latest period's pledge)
      WHEN yp."id" IS NULL                THEN 'excluded: no pledge'
      WHEN lp."endDate" IS NULL           THEN 'excluded: no period'
      WHEN lp."endDate" < p.cutoff        THEN 'excluded: renews before 2027'
      WHEN lp."endDate" >= p.cutoff_next  THEN 'excluded: renews 2028 or later'
      WHEN yp."donation" > 0              THEN 'excluded: donation'
      WHEN yp."donation" < 0              THEN 'excluded: reduced'
      ELSE 'included: regular'
    END AS reason
  FROM public.memberships m
  CROSS JOIN params p
  JOIN public."membershipTypes" mt ON mt."id" = m."membershipTypeId"
  LEFT JOIN latest_period lp       ON lp."membershipId" = m."id"
  LEFT JOIN autopay_pledge ap      ON ap.membership_id = m."id"
  LEFT JOIN public.pledges lpp     ON lpp."id" = lp."pledgeId"
  LEFT JOIN public.pledges yp      ON yp."id" = COALESCE(ap.pledge_id, lp."pledgeId")
  WHERE m."active" = true
),
everyone AS (
  SELECT * FROM stripe
  UNION ALL
  SELECT * FROM legacy
)
SELECT
  billing_interval,
  system,
  reason,
  count(*)                AS subscriptions,
  count(DISTINCT user_id) AS users
FROM everyone
GROUP BY 1, 2, 3
ORDER BY 1, 2, 4 DESC
`

/**
 * @returns {Promise<{ billing_interval: string, system: string, reason: string, subscriptions: string, users: string }[]>}
 */
const getOverview = (pgdb) => pgdb.query(OVERVIEW_SQL)

module.exports = { getOverview }
