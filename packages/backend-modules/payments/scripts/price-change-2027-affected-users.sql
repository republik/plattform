-- Price change 01.01.2027 – who is affected?
-- Rule (price-change-2027.md): every renewal on/after 01.01.2027 pays the new
-- price (24 / 260), EXCEPT reduced, recurring donation, benefactor, opt-out.
-- Here: members whose next renewal is >= 01.01.2027 AND who pay either the
-- regular price or the Einstiegsangebot (one-off discount that ends with the
-- next renewal).
--
-- NOTE: the opt-out list is not applied (not stored in the DB yet).


-- ===========================================================================
-- 1) New payments system (Stripe subscriptions, payments.subscriptions)
-- ===========================================================================
-- Regular / Einstieg is judged by the subscription's latest invoice:
--   * exactly one line item at the OLD list price (no donation item, not
--     benefactor, not already on the new 260 / 24 price)
--   * no discount, OR the Einstieg discount (once-coupon: 18.– Project R,
--     11.– Republik) on the subscription's FIRST invoice
-- Reduced / Ausbildung / U30 / other coupons have other discount amounts or
-- the reduced-price metadata → excluded.

WITH params AS (
  SELECT '2027-01-01 00:00 Europe/Zurich'::timestamptz AS cutoff
),
latest_invoice AS (
  SELECT DISTINCT ON (i."subscriptionId")
    i.*,
    count(*) OVER (PARTITION BY i."subscriptionId") AS invoice_count
  FROM payments.invoices i
  WHERE i."status" <> 'void'
  ORDER BY i."subscriptionId", i."periodStart" DESC, i."createdAt" DESC
)
SELECT
  u."id"                         AS user_id,
  u."email",
  u."firstName",
  u."lastName",
  s."company",
  s."type"                       AS subscription_type,
  s."externalId"                 AS stripe_subscription_id,
  s."status",
  s."currentPeriodEnd"           AS next_renewal,
  (li."totalBeforeDiscount" / 100.0)::numeric(10,2) AS list_price,
  (li."totalDiscountAmount" / 100.0)::numeric(10,2) AS discount,
  (li."total" / 100.0)::numeric(10,2) AS paid_last_invoice,
  s."metadata"->>'discountName'  AS discount_name,
  CASE WHEN li."totalDiscountAmount" = 0 THEN 'regular'
       WHEN s."metadata"->>'discountName' IN ('Frühlingskampagne 2026', 'Herbst 26 Rabatt', 'Zurück zur Republik') THEN 'campaign'
       ELSE 'einstieg' END AS segment
FROM payments.subscriptions s
CROSS JOIN params p
JOIN latest_invoice li ON li."subscriptionId" = s."id"
JOIN public.users u    ON u."id" = s."userId"
WHERE s."provider" = 'STRIPE'
  AND s."status" IN ('active', 'trialing', 'past_due')
  AND s."type" IN ('YEARLY_SUBSCRIPTION', 'MONTHLY_SUBSCRIPTION')  -- no benefactor
  AND COALESCE(s."cancelAtPeriodEnd", false) = false               -- will actually renew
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
  -- one item at the old list price → no donation, not yet on the new price
  AND jsonb_array_length(li."items") = 1
  AND (
       (s."type" = 'YEARLY_SUBSCRIPTION'  AND li."totalBeforeDiscount" = 24000)
    OR (s."type" = 'MONTHLY_SUBSCRIPTION' AND li."totalBeforeDiscount" = 2200)
  )
  -- regular price, or Einstieg (once-coupon → only on the first invoice)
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
ORDER BY s."currentPeriodEnd", u."email";


-- ===========================================================================
-- 2) Legacy system (pledges / memberships)
-- ===========================================================================
-- Same segmentation as in price-change-2027.md §8: the pledge behind the
-- membership's LATEST period decides (AutoPay keeps attaching new periods to
-- the old pledge, so this is the pledge whose total will be charged again).
--   donation = 0 → regular (affected)
--   donation > 0 → with donation (keeps price)   – excluded
--   donation < 0 → reduced (keeps price)         – excluded
--   no pledge    → "unknown" (bonus/admin periods) – excluded, check separately
-- Benefactor and YEARLY_ABO are not affected.
-- Einstieg does not exist for legacy renewals (no new legacy sales).
-- pledge_total can be a multiple of the price (e.g. 480 = 2 × 240) when one
-- pledge covers several memberships (PROLONG for own + gifted memberships, or
-- one option with amount 2). AutoPay charges the option price per membership
-- when the pledge has several options, but the WHOLE pledge total when it has
-- a single option (AutoPay.suggest: pledgeOptions.length > 1 ? price : total).

WITH params AS (
  SELECT '2027-01-01 00:00 Europe/Zurich'::timestamptz AS cutoff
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
    mp."membershipId", mp."endDate", mp."pledgeId", mp."kind"
  FROM public."membershipPeriods" mp
  ORDER BY mp."membershipId", mp."endDate" DESC
)
SELECT
  u."id"                  AS user_id,
  u."email",
  u."firstName",
  u."lastName",
  mt."name"               AS membership_type,
  m."id"                  AS membership_id,
  m."sequenceNumber",
  m."autoPay",
  lp."endDate"            AS next_renewal,
  -- price of THIS membership in the pledge (pledge total can cover several)
  (po."price" / 100.0)::numeric(10,2)  AS membership_price,
  po."amount"             AS option_amount,
  opts.option_count       AS pledge_option_count,
  (pl."total" / 100.0)::numeric(10,2)    AS pledge_total,
  (pl."donation" / 100.0)::numeric(10,2) AS pledge_donation,
  pk."name"               AS pledge_package,
  -- payer can differ from the member (e.g. one PROLONG pledge for several memberships)
  pl."userId"             AS payer_user_id,
  payer."email"           AS payer_email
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
JOIN public.packages pk          ON pk."id" = pl."packageId"
JOIN public.users u              ON u."id" = m."userId"
JOIN public.users payer          ON payer."id" = pl."userId"
CROSS JOIN LATERAL (
  SELECT count(*) AS option_count
  FROM public."pledgeOptions" x
  WHERE x."pledgeId" = pl."id" AND x."amount" >= 1
) opts
LEFT JOIN LATERAL (
  -- same lookup as AutoPay.suggest: the option linked to this membership,
  -- or the only option of the pledge
  SELECT x."price", x."amount"
  FROM public."pledgeOptions" x
  WHERE x."pledgeId" = pl."id" AND x."amount" >= 1
    AND (x."membershipId" = m."id" OR opts.option_count = 1)
  ORDER BY (x."membershipId" = m."id") DESC NULLS LAST
  LIMIT 1
) po ON true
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
ORDER BY lp."endDate", u."email";


-- ===========================================================================
-- 3) Summary: counts per billing interval (monthly vs. yearly), both systems
-- ===========================================================================
-- Same filters as 1) and 2). Monthly = Stripe MONTHLY_SUBSCRIPTION + legacy
-- MONTHLY_ABO; yearly = Stripe YEARLY_SUBSCRIPTION + legacy ABO / ABO_GIVE_MONTHS.
-- Rows with system = NULL are the totals per interval; with interval = NULL
-- the grand total.

WITH params AS (
  SELECT '2027-01-01 00:00 Europe/Zurich'::timestamptz AS cutoff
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
  billing_interval,
  system,
  count(*)                                     AS subscriptions,
  count(DISTINCT user_id)                      AS users,
  count(*) FILTER (WHERE segment = 'regular')  AS regular,
  count(*) FILTER (WHERE segment = 'einstieg') AS einstieg,
  count(*) FILTER (WHERE segment = 'campaign') AS campaign,
  min(next_renewal)                            AS earliest_renewal,
  max(next_renewal)                            AS latest_renewal
FROM affected
GROUP BY GROUPING SETS ((billing_interval, system), (billing_interval), ())
ORDER BY billing_interval NULLS LAST, system NULLS LAST;


-- ===========================================================================
-- 4) ALL monthly abos (both systems) – for the announcement mail
-- ===========================================================================
-- Monthly subscribers get no renewal notice (invoiceUpcoming.ts sends it only
-- for yearly), so the announcement is their only information.
-- No price / discount / date filter here: every running monthly abo is listed,
-- with a reason column so the mail variant can be chosen:
--   affected = true  → pays 24.– from the first renewal in 2027
--   affected = false → keeps its price (reason says why) or won't renew

WITH latest_invoice AS (
  SELECT DISTINCT ON (i."subscriptionId")
    i.*,
    count(*) OVER (PARTITION BY i."subscriptionId") AS invoice_count
  FROM payments.invoices i
  WHERE i."status" <> 'void'
  ORDER BY i."subscriptionId", i."periodStart" DESC, i."createdAt" DESC
),
stripe_monthly AS (
  SELECT
    'stripe'::text                  AS system,
    s."userId"                      AS user_id,
    s."externalId"                  AS ref,
    s."status"::text                AS status,
    s."currentPeriodEnd"            AS next_renewal,
    (li."totalBeforeDiscount" / 100.0)::numeric(10,2) AS list_price,
    (li."totalDiscountAmount" / 100.0)::numeric(10,2) AS discount,
    s."metadata"->>'discountName'   AS discount_name,
    CASE
      WHEN EXISTS (
        SELECT 1 FROM payments.subscription_upgrades su
        WHERE su.subscription_id = s."id"
          AND su.status IN ('initialized', 'pending', 'registered', 'processing')
      )                                                             THEN 'upgrade booked'
      WHEN s."cancelAtPeriodEnd" OR s."cancelAt" IS NOT NULL       THEN 'cancelling'
      WHEN s."metadata" ? 'republik.reduced-price-reason'           THEN 'reduced'
      WHEN li."id" IS NULL                                          THEN 'no invoice – check'
      WHEN jsonb_array_length(li."items") > 1                       THEN 'donation / extra item'
      WHEN li."totalBeforeDiscount" = 2400                          THEN 'already on 24.–'
      WHEN li."totalBeforeDiscount" <> 2200                         THEN 'other price – check'
      WHEN li."totalDiscountAmount" = 0                             THEN 'regular'
      WHEN li."totalDiscountAmount" = 1100                          THEN 'einstieg'  -- 11.– on 22.–
      ELSE 'other discount (U30 etc.)'
    END AS reason
  FROM payments.subscriptions s
  LEFT JOIN latest_invoice li ON li."subscriptionId" = s."id"
  WHERE s."provider" = 'STRIPE'
    AND s."type" = 'MONTHLY_SUBSCRIPTION'
    AND s."status" IN ('active', 'trialing', 'past_due')
),
latest_period AS (
  SELECT DISTINCT ON (mp."membershipId")
    mp."membershipId", mp."endDate", mp."pledgeId"
  FROM public."membershipPeriods" mp
  ORDER BY mp."membershipId", mp."endDate" DESC
),
legacy_monthly AS (
  SELECT
    'legacy'::text                  AS system,
    m."userId"                      AS user_id,
    m."subscriptionId"              AS ref,
    CASE WHEN m."renew" THEN 'active' ELSE 'active, not renewing' END AS status,
    lp."endDate"                    AS next_renewal,
    (pl."total" / 100.0)::numeric(10,2) AS list_price,  -- pledge total
    (pl."donation" / 100.0)::numeric(10,2) AS discount,  -- pledge donation (+/-)
    NULL::text                      AS discount_name,
    CASE
      WHEN NOT m."renew"            THEN 'cancelling'
      WHEN lp."endDate" IS NULL
        OR lp."endDate" + m."graceInterval" < now() THEN 'stale period – check'
      WHEN pl."id" IS NULL          THEN 'no pledge – check'
      WHEN pl."total" = 2200        THEN 'regular'
      WHEN pl."total" = 1100        THEN 'einstieg'
      WHEN pl."donation" > 0        THEN 'donation'
      WHEN pl."donation" < 0        THEN 'reduced'
      ELSE 'other total – check'
    END AS reason
  FROM public.memberships m
  JOIN public."membershipTypes" mt ON mt."id" = m."membershipTypeId"
  LEFT JOIN latest_period lp       ON lp."membershipId" = m."id"
  LEFT JOIN public.pledges pl      ON pl."id" = lp."pledgeId"
  WHERE m."active" = true
    AND mt."name" = 'MONTHLY_ABO'
    AND m."subscriptionId" IS NOT NULL   -- no Stripe subscription → nothing to bill
),
monthly AS (
  SELECT * FROM stripe_monthly
  UNION ALL
  SELECT * FROM legacy_monthly
)
SELECT
  u."id"        AS user_id,
  u."email",
  u."firstName",
  u."lastName",
  mo.system,
  mo.ref,
  mo.status,
  mo.next_renewal,
  mo.list_price,
  mo.discount,
  mo.discount_name,
  mo.reason,
  mo.reason IN ('regular', 'einstieg') AS affected
FROM monthly mo
JOIN public.users u ON u."id" = mo.user_id
ORDER BY affected DESC, mo.reason, u."email";

-- Counts per reason:
-- replace the final SELECT above with
--   SELECT system, reason, count(*), count(DISTINCT user_id)
--   FROM monthly GROUP BY ROLLUP (reason, system) ORDER BY 1, 2;


-- ===========================================================================
-- 5) Diagnostic: legacy MONTHLY_ABO flagged active, by end of latest period
-- ===========================================================================
WITH latest_period AS (
  SELECT DISTINCT ON (mp."membershipId") mp."membershipId", mp."endDate"
  FROM public."membershipPeriods" mp
  ORDER BY mp."membershipId", mp."endDate" DESC
)
SELECT
  date_trunc('month', lp."endDate")::date AS latest_period_end_month,
  count(*)                                AS memberships,
  count(*) FILTER (WHERE m."renew")       AS renewing,
  count(*) FILTER (WHERE m."subscriptionId" IS NOT NULL) AS with_stripe_subscription
FROM public.memberships m
JOIN public."membershipTypes" mt ON mt."id" = m."membershipTypeId"
LEFT JOIN latest_period lp       ON lp."membershipId" = m."id"
WHERE m."active" = true
  AND mt."name" = 'MONTHLY_ABO'
GROUP BY 1
ORDER BY 1 NULLS FIRST;


-- ===========================================================================
-- 6) Legacy yearly: pledges with ONE option and amount > 1 (e.g. 2 × ABO)
-- ===========================================================================
-- Uses the same pledge as AutoPay.suggest (lib/AutoPay.js): the latest
-- SUCCESSFUL pledge among the pledgeOptions linked to the membership
-- (membershipId) or to the membership's original pledge (memberships.pledgeId).
-- With a single option (amount >= 1) AutoPay charges pledge.total – so a
-- pledge for 2 memberships charges 480.– for each renewal of one membership.
-- Also shows whether that pledge is the one behind the latest period (what
-- queries 2/3 use).

WITH autopay_pledge AS (
  SELECT DISTINCT ON (m."id")
    m."id" AS membership_id,
    pl.*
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
options AS (
  SELECT
    po."pledgeId",
    count(*)                     AS option_count,
    max(po."amount")             AS max_amount
  FROM public."pledgeOptions" po
  WHERE po."amount" >= 1
  GROUP BY po."pledgeId"
)
SELECT
  mt."name"                                     AS membership_type,
  m."autoPay",
  count(*)                                      AS memberships,
  count(*) FILTER (WHERE o.option_count = 1 AND o.max_amount > 1)
                                                AS single_option_amount_gt_1,
  count(*) FILTER (WHERE o.option_count = 1 AND o.max_amount > 1
                     AND ap."donation" = 0)     AS of_which_no_donation,
  count(*) FILTER (WHERE ap."id" IS DISTINCT FROM lp."pledgeId")
                                                AS autopay_pledge_differs_from_latest_period
FROM public.memberships m
JOIN public."membershipTypes" mt ON mt."id" = m."membershipTypeId"
LEFT JOIN autopay_pledge ap      ON ap.membership_id = m."id"
LEFT JOIN options o              ON o."pledgeId" = ap."id"
LEFT JOIN latest_period lp       ON lp."membershipId" = m."id"
WHERE m."active" = true
  AND m."renew"  = true
  AND mt."name" IN ('ABO', 'ABO_GIVE_MONTHS')
GROUP BY ROLLUP (mt."name", m."autoPay")
ORDER BY 1 NULLS LAST, 2 NULLS LAST;

-- List of the affected memberships: replace the SELECT … GROUP BY above with
--   SELECT m."id", m."userId", ap."userId" AS payer, ap."total", ap."donation",
--          o.max_amount, lp."endDate", m."autoPay"
--   FROM … (same FROM/JOINs) …
--   WHERE … AND o.option_count = 1 AND o.max_amount > 1;


-- ===========================================================================
-- 7) Legacy yearly: where AutoPay pledge ≠ latest-period pledge – what differs?
-- ===========================================================================
-- Same CTEs as 6). Segment = regular (donation 0) / donation / reduced / none.
WITH autopay_pledge AS (
  SELECT DISTINCT ON (m."id")
    m."id" AS membership_id,
    pl.*
  FROM public.memberships m
  JOIN public."pledgeOptions" po
    ON po."membershipId" = m."id" OR po."pledgeId" = m."pledgeId"
  JOIN public.pledges pl
    ON pl."id" = po."pledgeId" AND pl."status" = 'SUCCESSFUL'
  ORDER BY m."id", pl."createdAt" DESC
),
latest_period AS (
  SELECT DISTINCT ON (mp."membershipId")
    mp."membershipId", mp."endDate", mp."pledgeId", mp."kind"
  FROM public."membershipPeriods" mp
  ORDER BY mp."membershipId", mp."endDate" DESC
)
SELECT
  lp."kind"                                         AS latest_period_kind,
  CASE WHEN lpp."id" IS NULL THEN 'none'
       WHEN lpp."donation" = 0 THEN 'regular'
       WHEN lpp."donation" > 0 THEN 'donation'
       ELSE 'reduced' END                           AS latest_period_pledge,
  CASE WHEN ap."id" IS NULL THEN 'none'
       WHEN ap."donation" = 0 THEN 'regular'
       WHEN ap."donation" > 0 THEN 'donation'
       ELSE 'reduced' END                           AS autopay_pledge,
  lp."endDate" >= make_timestamptz(2027, 1, 1, 0, 0, 0, 'Europe/Zurich') AS renews_2027,
  count(*)                                          AS memberships,
  count(*) FILTER (WHERE m."autoPay")               AS with_autopay
FROM public.memberships m
JOIN public."membershipTypes" mt ON mt."id" = m."membershipTypeId"
LEFT JOIN autopay_pledge ap      ON ap.membership_id = m."id"
LEFT JOIN latest_period lp       ON lp."membershipId" = m."id"
LEFT JOIN public.pledges lpp     ON lpp."id" = lp."pledgeId"
WHERE m."active" = true
  AND m."renew"  = true
  AND mt."name" IN ('ABO', 'ABO_GIVE_MONTHS')
  AND ap."id" IS DISTINCT FROM lp."pledgeId"
GROUP BY 1, 2, 3, 4
ORDER BY memberships DESC;


-- ===========================================================================
-- 8) Yearly with next renewal in 2028 or later (would get «… im Jahr 2027»)
-- ===========================================================================
-- Same classification as 2) (AutoPay pledge, fallback latest-period pledge),
-- donation = 0 only, i.e. the ones queries 2/3 currently include.
WITH autopay_pledge AS (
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
    mp."membershipId", mp."endDate", mp."pledgeId", mp."kind"
  FROM public."membershipPeriods" mp
  ORDER BY mp."membershipId", mp."endDate" DESC
)
SELECT
  'legacy'                AS system,
  mt."name"               AS membership_type,
  m."id"                  AS membership_id,
  u."email",
  m."autoPay",
  lp."kind"               AS latest_period_kind,
  lp."endDate"            AS next_renewal,
  (SELECT count(*) FROM public."membershipPeriods" mp
    WHERE mp."membershipId" = m."id"
      AND mp."endDate" > now())  AS periods_in_future,
  (pl."total" / 100.0)::numeric(10,2) AS pledge_total
FROM public.memberships m
JOIN public."membershipTypes" mt ON mt."id" = m."membershipTypeId"
JOIN latest_period lp            ON lp."membershipId" = m."id"
LEFT JOIN autopay_pledge ap      ON ap.membership_id = m."id"
JOIN public.pledges pl           ON pl."id" = COALESCE(ap.pledge_id, lp."pledgeId")
JOIN public.users u              ON u."id" = m."userId"
WHERE m."active" = true
  AND m."renew"  = true
  AND mt."name" IN ('ABO', 'ABO_GIVE_MONTHS')
  AND pl."donation" = 0
  AND lp."endDate" >= make_timestamptz(2028, 1, 1, 0, 0, 0, 'Europe/Zurich')
UNION ALL
SELECT
  'stripe', s."type"::text, s."id", u."email", NULL, NULL,
  s."currentPeriodEnd", NULL, NULL
FROM payments.subscriptions s
JOIN public.users u ON u."id" = s."userId"
WHERE s."type" = 'YEARLY_SUBSCRIPTION'
  AND s."status" IN ('active', 'trialing', 'past_due')
  AND s."currentPeriodEnd" >= make_timestamptz(2028, 1, 1, 0, 0, 0, 'Europe/Zurich')
ORDER BY next_renewal;


-- ===========================================================================
-- 9) Monthly abos in their grace period (excluded since 02.12.) – check by hand
-- ===========================================================================
-- Latest period already ended, membership still active (graceInterval).
-- Look up the subscription in Stripe (Republik account): past_due = payment
-- failed; active with a paid invoice = webhook did not create the period.
SELECT
  'legacy'               AS system,
  m."id"                 AS membership_id,
  u."email",
  m."subscriptionId"     AS stripe_subscription_id,
  lp."endDate"           AS period_ended,
  lp."endDate" + m."graceInterval" AS grace_until,
  m."renew"
FROM public.memberships m
JOIN public."membershipTypes" mt ON mt."id" = m."membershipTypeId"
JOIN public.users u              ON u."id" = m."userId"
JOIN LATERAL (
  SELECT max(mp."endDate") AS "endDate"
  FROM public."membershipPeriods" mp WHERE mp."membershipId" = m."id"
) lp ON true
WHERE m."active" = true
  AND mt."name" = 'MONTHLY_ABO'
  AND m."subscriptionId" IS NOT NULL
  AND lp."endDate" < now()
  AND lp."endDate" + m."graceInterval" >= now()
UNION ALL
-- Stripe monthly: past_due = renewal payment failed, Stripe is retrying
SELECT
  'stripe', s."id", u."email", s."externalId",
  s."currentPeriodStart", NULL, NOT COALESCE(s."cancelAtPeriodEnd", false)
FROM payments.subscriptions s
JOIN public.users u ON u."id" = s."userId"
WHERE s."type" = 'MONTHLY_SUBSCRIPTION'
  AND s."status" = 'past_due'
ORDER BY period_ended;


-- ===========================================================================
-- 10) Overview: everyone with a running subscription / membership –
--     included in the mailing or excluded, and why
-- ===========================================================================
-- Same rules as 1)–3); the "included" rows must add up to query 3.
-- Reasons are checked in the order of the CASE (first match wins).
-- Rows with reason = NULL are totals (per interval + included, and overall).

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
  reason LIKE 'included%' AS included,
  reason,
  count(*)                AS subscriptions,
  count(DISTINCT user_id) AS users
FROM everyone
GROUP BY GROUPING SETS (
  (billing_interval, system, reason),
  (billing_interval, (reason LIKE 'included%')),
  ()
)
ORDER BY billing_interval NULLS LAST, system NULLS LAST,
         reason LIKE 'included%' DESC, subscriptions DESC;


-- ===========================================================================
-- 11) Stripe "other discount" breakdown – who is behind it?
-- ===========================================================================
-- Same pre-filters as the stripe part of 10) up to the discount check.
-- first_invoice = true + a one-off campaign amount → the discount is likely
-- gone at the next renewal (pays the full new price, like Einstieg).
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
)
SELECT
  CASE s."type" WHEN 'MONTHLY_SUBSCRIPTION' THEN 'monthly' ELSE 'yearly' END AS billing_interval,
  (li."totalDiscountAmount" / 100.0)::numeric(10,2) AS discount,
  (li."total" / 100.0)::numeric(10,2)               AS pays,
  li.invoice_count = 1                              AS first_invoice,
  s."metadata"->>'discountName'                     AS discount_name,
  count(*)                                          AS subscriptions
FROM payments.subscriptions s
CROSS JOIN params p
JOIN latest_invoice li ON li."subscriptionId" = s."id"
WHERE s."provider" = 'STRIPE'
  AND s."status" IN ('active', 'trialing', 'past_due')
  AND s."type" IN ('YEARLY_SUBSCRIPTION', 'MONTHLY_SUBSCRIPTION')
  AND NOT (COALESCE(s."cancelAtPeriodEnd", false) OR s."cancelAt" IS NOT NULL)
  AND NOT EXISTS (
    SELECT 1 FROM payments.subscription_upgrades su
    WHERE su.subscription_id = s."id"
      AND su.status IN ('initialized', 'pending', 'registered', 'processing')
  )
  AND NOT COALESCE(s."metadata", '{}'::jsonb) ? 'republik.reduced-price-reason'
  AND jsonb_array_length(li."items") = 1
  AND (
       (s."type" = 'YEARLY_SUBSCRIPTION'  AND li."totalBeforeDiscount" = 24000
        AND s."currentPeriodEnd" >= p.cutoff AND s."currentPeriodEnd" < p.cutoff_next)
    OR (s."type" = 'MONTHLY_SUBSCRIPTION' AND li."totalBeforeDiscount" = 2200)
  )
  AND li."totalDiscountAmount" > 0
  -- not the ones already included as Einstieg
  AND NOT (s."type" = 'MONTHLY_SUBSCRIPTION' AND li."totalDiscountAmount" = 1100)
  AND NOT (s."type" = 'YEARLY_SUBSCRIPTION' AND li.invoice_count = 1
           AND li."totalDiscountAmount" = 1800
           AND (s."metadata"->>'discountName' IS NULL
                OR s."metadata"->>'discountName' ILIKE '%einstieg%'))
GROUP BY 1, 2, 3, 4, 5
ORDER BY 1, subscriptions DESC;
