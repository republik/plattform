-- Memberships, pledges, payments and subscriptions without free text, voucher codes or payment provider IDs.
-- IDs of person-related rows are pseudonymised with the secret in analytics_private.config;
-- reference tables (packages, membership types, rewards, companies …) keep their IDs.
-- Timestamps are truncated to the hour.

-- public: memberships

CREATE VIEW analytics.memberships AS
SELECT
  left(encode(hmac(m.id::text, s.secret, 'sha256'), 'hex'), 32)::uuid AS id,
  left(encode(hmac(m."userId"::text, s.secret, 'sha256'), 'hex'), 32)::uuid AS user_id,
  m."membershipTypeId" AS membership_type_id,
  left(encode(hmac(m."pledgeId"::text, s.secret, 'sha256'), 'hex'), 32)::uuid AS pledge_id,
  left(encode(hmac(m."succeedingMembershipId"::text, s.secret, 'sha256'), 'hex'), 32)::uuid AS succeeding_membership_id,
  m.active,
  m.renew,
  m."autoPay" AS auto_pay,
  m."reducedPrice" AS reduced_price,
  m.voucherable,
  m."accessGranted" AS access_granted,
  m."initialPeriods" AS initial_periods,
  m."initialInterval"::text AS initial_interval,
  m."graceInterval" AS grace_interval,
  date_trunc('hour', m."latestPaymentFailedAt") AS latest_payment_failed_at,
  date_trunc('hour', m."createdAt") AS created_at,
  date_trunc('hour', m."updatedAt") AS updated_at
FROM public.memberships m
CROSS JOIN analytics_private.config s;

CREATE VIEW analytics.membership_periods AS
SELECT
  left(encode(hmac(mp.id::text, s.secret, 'sha256'), 'hex'), 32)::uuid AS id,
  left(encode(hmac(mp."membershipId"::text, s.secret, 'sha256'), 'hex'), 32)::uuid AS membership_id,
  left(encode(hmac(mp."pledgeId"::text, s.secret, 'sha256'), 'hex'), 32)::uuid AS pledge_id,
  mp.kind,
  date_trunc('hour', mp."beginDate") AS begin_date,
  date_trunc('hour', mp."endDate") AS end_date,
  date_trunc('hour', mp."createdAt") AS created_at,
  date_trunc('hour', mp."updatedAt") AS updated_at
FROM public."membershipPeriods" mp
CROSS JOIN analytics_private.config s;

CREATE VIEW analytics.membership_types AS
SELECT
  mt.id,
  mt.name,
  mt.price,
  mt.interval::text AS interval,
  mt."rewardId" AS reward_id,
  mt."rewardType"::text AS reward_type,
  mt."companyId" AS company_id,
  mt."minPeriods" AS min_periods,
  mt."maxPeriods" AS max_periods,
  mt."defaultPeriods" AS default_periods,
  mt."requireAddress" AS require_address,
  mt."autoPayMutable" AS auto_pay_mutable,
  date_trunc('hour', mt."createdAt") AS created_at,
  date_trunc('hour', mt."updatedAt") AS updated_at
FROM public."membershipTypes" mt;

CREATE VIEW analytics.membership_cancellations AS
SELECT
  left(encode(hmac(mc.id::text, s.secret, 'sha256'), 'hex'), 32)::uuid AS id,
  left(encode(hmac(mc."membershipId"::text, s.secret, 'sha256'), 'hex'), 32)::uuid AS membership_id,
  mc.category,
  mc."cancelledViaSupport" AS cancelled_via_support,
  mc."suppressConfirmation" AS suppress_confirmation,
  mc."suppressWinback" AS suppress_winback,
  date_trunc('hour', mc."revokedAt") AS revoked_at,
  date_trunc('hour', mc."createdAt") AS created_at,
  date_trunc('hour', mc."updatedAt") AS updated_at
FROM public."membershipCancellations" mc
CROSS JOIN analytics_private.config s;

-- public: pledges and payments

CREATE VIEW analytics.pledges AS
SELECT
  left(encode(hmac(p.id::text, s.secret, 'sha256'), 'hex'), 32)::uuid AS id,
  left(encode(hmac(p."userId"::text, s.secret, 'sha256'), 'hex'), 32)::uuid AS user_id,
  p."packageId" AS package_id,
  p.status::text AS status,
  p.total,
  p.donation,
  p."sendConfirmMail" AS send_confirm_mail,
  p.payload ->> 'utm_source' AS utm_source,
  p.payload ->> 'utm_medium' AS utm_medium,
  p.payload ->> 'utm_campaign' AS utm_campaign,
  p.payload ->> 'utm_content' AS utm_content,
  p.payload ->> 'utm_term' AS utm_term,
  p.payload ->> 'referral_campaign' AS referral_campaign,
  p.payload -> 'app' ->> 'platform' AS app_platform,
  p.payload -> 'app' ->> 'version' AS app_version,
  date_trunc('hour', p."createdAt") AS created_at,
  date_trunc('hour', p."updatedAt") AS updated_at
FROM public.pledges p
CROSS JOIN analytics_private.config s;

CREATE VIEW analytics.pledge_options AS
SELECT
  left(encode(hmac(po.id::text, s.secret, 'sha256'), 'hex'), 32)::uuid AS id,
  left(encode(hmac(po."pledgeId"::text, s.secret, 'sha256'), 'hex'), 32)::uuid AS pledge_id,
  po."templateId" AS template_id,
  left(encode(hmac(po."membershipId"::text, s.secret, 'sha256'), 'hex'), 32)::uuid AS membership_id,
  po.amount,
  po.price,
  po.total,
  po.vat,
  po.periods,
  po."autoPay" AS auto_pay,
  po."accessGranted" AS access_granted,
  date_trunc('hour', po."createdAt") AS created_at,
  date_trunc('hour', po."updatedAt") AS updated_at
FROM public."pledgeOptions" po
CROSS JOIN analytics_private.config s;

CREATE VIEW analytics.pledge_payments AS
SELECT
  left(encode(hmac(pp.id::text, s.secret, 'sha256'), 'hex'), 32)::uuid AS id,
  left(encode(hmac(pp."pledgeId"::text, s.secret, 'sha256'), 'hex'), 32)::uuid AS pledge_id,
  left(encode(hmac(pp."paymentId"::text, s.secret, 'sha256'), 'hex'), 32)::uuid AS payment_id,
  pp."paymentType"::text AS payment_type,
  date_trunc('hour', pp."createdAt") AS created_at,
  date_trunc('hour', pp."updatedAt") AS updated_at
FROM public."pledgePayments" pp
CROSS JOIN analytics_private.config s;

CREATE VIEW analytics.payments AS
SELECT
  left(encode(hmac(pay.id::text, s.secret, 'sha256'), 'hex'), 32)::uuid AS id,
  pay.method::text AS method,
  pay.status::text AS status,
  pay.type::text AS type,
  pay.total,
  pay."dueDate" AS due_date,
  pay."paperInvoice" AS paper_invoice,
  pay.exported,
  date_trunc('hour', pay."createdAt") AS created_at,
  date_trunc('hour', pay."updatedAt") AS updated_at
FROM public.payments pay
CROSS JOIN analytics_private.config s;

-- public: reference tables

CREATE VIEW analytics.packages AS
SELECT
  pkg.id,
  pkg.name,
  pkg."group",
  pkg."order" AS sort_order,
  pkg.custom,
  pkg."isAutoActivateUserMembership" AS is_auto_activate_user_membership,
  pkg."paymentMethods"::text[] AS payment_methods,
  pkg."crowdfundingId" AS crowdfunding_id,
  pkg."companyId" AS company_id,
  date_trunc('hour', pkg."createdAt") AS created_at,
  date_trunc('hour', pkg."updatedAt") AS updated_at
FROM public.packages pkg;

CREATE VIEW analytics.package_options AS
SELECT
  pko.id,
  pko."packageId" AS package_id,
  pko."rewardId" AS reward_id,
  pko.price,
  pko."userPrice" AS user_price,
  pko."minUserPrice" AS min_user_price,
  pko."fixedPrice" AS fixed_price,
  pko."minAmount" AS min_amount,
  pko."maxAmount" AS max_amount,
  pko."defaultAmount" AS default_amount,
  pko.vat,
  pko."order" AS sort_order,
  pko."autoPay" AS auto_pay,
  pko."accessGranted" AS access_granted,
  pko."payMoreSuggestion" AS pay_more_suggestion,
  pko.disabled,
  date_trunc('hour', pko."disabledAt") AS disabled_at,
  date_trunc('hour', pko."hiddenAt") AS hidden_at,
  date_trunc('hour', pko."createdAt") AS created_at,
  date_trunc('hour', pko."updatedAt") AS updated_at
FROM public."packageOptions" pko;

CREATE VIEW analytics.rewards AS
SELECT
  r.id,
  r.type::text AS type,
  date_trunc('hour', r."createdAt") AS created_at,
  date_trunc('hour', r."updatedAt") AS updated_at
FROM public.rewards r;

CREATE VIEW analytics.goodies AS
SELECT
  g.id,
  g.name,
  g."rewardId" AS reward_id,
  g."rewardType"::text AS reward_type,
  g."requireAddress" AS require_address,
  date_trunc('hour', g."createdAt") AS created_at,
  date_trunc('hour', g."updatedAt") AS updated_at
FROM public.goodies g;

CREATE VIEW analytics.companies AS
SELECT
  c.id,
  c.name,
  date_trunc('hour', c."createdAt") AS created_at,
  date_trunc('hour', c."updatedAt") AS updated_at
FROM public.companies c;

CREATE VIEW analytics.crowdfundings AS
SELECT
  cf.id,
  cf.name,
  date_trunc('hour', cf."beginDate") AS begin_date,
  date_trunc('hour', cf."endDate") AS end_date,
  date_trunc('hour', cf."createdAt") AS created_at,
  date_trunc('hour', cf."updatedAt") AS updated_at
FROM public.crowdfundings cf;

-- payments schema: subscriptions, invoices, charges, orders

CREATE VIEW analytics.subscriptions AS
SELECT
  left(encode(hmac(sub.id::text, s.secret, 'sha256'), 'hex'), 32)::uuid AS id,
  left(encode(hmac(sub."userId"::text, s.secret, 'sha256'), 'hex'), 32)::uuid AS user_id,
  sub.type::text AS type,
  sub.status::text AS status,
  sub.company::text AS company,
  sub.provider::text AS provider,
  sub."cancellationReason"::text AS cancellation_reason,
  sub."cancelAtPeriodEnd" AS cancel_at_period_end,
  date_trunc('hour', sub."cancelAt") AS cancel_at,
  date_trunc('hour', sub."canceledAt") AS canceled_at,
  date_trunc('hour', sub."endedAt") AS ended_at,
  date_trunc('hour', sub."currentPeriodStart") AS current_period_start,
  date_trunc('hour', sub."currentPeriodEnd") AS current_period_end,
  sub.metadata ->> 'utm_source' AS utm_source,
  sub.metadata ->> 'utm_medium' AS utm_medium,
  sub.metadata ->> 'utm_campaign' AS utm_campaign,
  sub.metadata ->> 'utm_content' AS utm_content,
  sub.metadata ->> 'utm_term' AS utm_term,
  sub.metadata ->> 'utm_id' AS utm_id,
  sub.metadata ->> 'coupon_campaign' AS coupon_campaign,
  sub.metadata ->> 'discountName' AS discount_name,
  sub.metadata ->> 'republik:subscription:origin' AS subscription_origin,
  sub.metadata ->> 'rep_trial_status' AS trial_status,
  sub.metadata ->> 'rep_ui_component' AS ui_component,
  sub.metadata ->> 'rep_paynote_title' AS paynote_title,
  sub.metadata ->> 'rep_metering_max_articles' AS metering_max_articles,
  sub.metadata ->> 'rep_metering_days_to_expire' AS metering_days_to_expire,
  date_trunc('hour', sub."createdAt") AS created_at,
  date_trunc('hour', sub."updatedAt") AS updated_at
FROM payments.subscriptions sub
CROSS JOIN analytics_private.config s;

CREATE VIEW analytics.subscription_cancellations AS
SELECT
  left(encode(hmac(sc.id::text, s.secret, 'sha256'), 'hex'), 32)::uuid AS id,
  left(encode(hmac(sc."subscriptionId"::text, s.secret, 'sha256'), 'hex'), 32)::uuid AS subscription_id,
  sc.category,
  sc."cancelledViaSupport" AS cancelled_via_support,
  sc."suppressConfirmation" AS suppress_confirmation,
  sc."suppressWinback" AS suppress_winback,
  date_trunc('hour', sc."revokedAt") AS revoked_at,
  date_trunc('hour', sc."createdAt") AS created_at,
  date_trunc('hour', sc."updatedAt") AS updated_at
FROM payments."subscriptionCancellations" sc
CROSS JOIN analytics_private.config s;

CREATE VIEW analytics.invoices AS
SELECT
  left(encode(hmac(i.id::text, s.secret, 'sha256'), 'hex'), 32)::uuid AS id,
  left(encode(hmac(i."userId"::text, s.secret, 'sha256'), 'hex'), 32)::uuid AS user_id,
  left(encode(hmac(i."subscriptionId"::text, s.secret, 'sha256'), 'hex'), 32)::uuid AS subscription_id,
  i.status::text AS status,
  i.company::text AS company,
  i.provider::text AS provider,
  i.total,
  i."totalBeforeDiscount" AS total_before_discount,
  i."totalExcludingTax" AS total_excluding_tax,
  i."totalTaxAmount" AS total_tax_amount,
  i."totalDiscountAmount" AS total_discount_amount,
  i.metadata ->> 'utm_source' AS utm_source,
  i.metadata ->> 'utm_medium' AS utm_medium,
  i.metadata ->> 'utm_campaign' AS utm_campaign,
  i.metadata ->> 'utm_content' AS utm_content,
  i.metadata ->> 'utm_term' AS utm_term,
  i.metadata ->> 'utm_id' AS utm_id,
  date_trunc('hour', i."periodStart") AS period_start,
  date_trunc('hour', i."periodEnd") AS period_end,
  date_trunc('hour', i."createdAt") AS created_at,
  date_trunc('hour', i."updatedAt") AS updated_at
FROM payments.invoices i
CROSS JOIN analytics_private.config s;

-- One row per discount on an invoice. From the Stripe discount objects in invoices.discounts only
-- coupon fields are extracted; discount, customer and subscription IDs and the start and end times are not output.
CREATE VIEW analytics.invoice_discounts AS
SELECT
  left(encode(hmac(i.id::text, s.secret, 'sha256'), 'hex'), 32)::uuid AS invoice_id,
  d.value -> 'coupon' ->> 'name' AS coupon_name,
  d.value -> 'coupon' -> 'metadata' ->> 'campaign' AS coupon_campaign,
  (d.value -> 'coupon' ->> 'amount_off')::integer AS amount_off,
  (d.value -> 'coupon' ->> 'percent_off')::numeric AS percent_off,
  d.value -> 'coupon' ->> 'currency' AS currency,
  d.value -> 'coupon' ->> 'duration' AS duration,
  (d.value -> 'coupon' ->> 'duration_in_months')::integer AS duration_in_months
FROM payments.invoices i
CROSS JOIN analytics_private.config s
CROSS JOIN LATERAL jsonb_array_elements(
  CASE WHEN jsonb_typeof(i.discounts) = 'array' THEN i.discounts ELSE '[]'::jsonb END
) d
WHERE jsonb_typeof(d.value) = 'object';

CREATE VIEW analytics.charges AS
SELECT
  left(encode(hmac(ch.id::text, s.secret, 'sha256'), 'hex'), 32)::uuid AS id,
  left(encode(hmac(ch."invoiceId"::text, s.secret, 'sha256'), 'hex'), 32)::uuid AS invoice_id,
  left(encode(hmac(ch."paymentIntentId", s.secret, 'sha256'), 'hex'), 32)::uuid AS payment_intent_id,
  ch.status::text AS status,
  ch.paid,
  ch."fullyRefunded" AS fully_refunded,
  ch.amount,
  ch."amountCaptured" AS amount_captured,
  ch."amountRefunded" AS amount_refunded,
  ch."paymentMethodType"::text AS payment_method_type,
  ch.company::text AS company,
  ch.provider::text AS provider,
  ch."failureCode" AS failure_code,
  date_trunc('hour', ch."createdAt") AS created_at,
  date_trunc('hour', ch."updatedAt") AS updated_at
FROM payments.charges ch
CROSS JOIN analytics_private.config s;

CREATE VIEW analytics.orders AS
SELECT
  left(encode(hmac(o.id::text, s.secret, 'sha256'), 'hex'), 32)::uuid AS id,
  left(encode(hmac(o."userId"::text, s.secret, 'sha256'), 'hex'), 32)::uuid AS user_id,
  left(encode(hmac(o."invoiceId"::text, s.secret, 'sha256'), 'hex'), 32)::uuid AS invoice_id,
  left(encode(hmac(o."subscriptionId"::text, s.secret, 'sha256'), 'hex'), 32)::uuid AS subscription_id,
  left(encode(hmac(o."paymentIntentId", s.secret, 'sha256'), 'hex'), 32)::uuid AS payment_intent_id,
  o.status::text AS status,
  o.company::text AS company,
  o.provider::text AS provider,
  o.metadata ->> 'utm_source' AS utm_source,
  o.metadata ->> 'utm_medium' AS utm_medium,
  o.metadata ->> 'utm_campaign' AS utm_campaign,
  o.metadata ->> 'utm_content' AS utm_content,
  o.metadata ->> 'utm_term' AS utm_term,
  o.metadata ->> 'utm_id' AS utm_id,
  o.metadata ->> 'coupon_campaign' AS coupon_campaign,
  o.metadata ->> 'discountName' AS discount_name,
  o.metadata ->> 'rep_discount' AS discount,
  o.metadata ->> 'republik:subscription:origin' AS subscription_origin,
  o.metadata ->> 'rep_trial_status' AS trial_status,
  o.metadata ->> 'rep_ui_component' AS ui_component,
  o.metadata ->> 'rep_paynote_title' AS paynote_title,
  date_trunc('hour', o."expiresAt") AS expires_at,
  date_trunc('hour', o."createdAt") AS created_at,
  date_trunc('hour', o."updatedAt") AS updated_at
FROM payments.orders o
CROSS JOIN analytics_private.config s;

CREATE VIEW analytics.order_line_items AS
SELECT
  left(encode(hmac(li.id::text, s.secret, 'sha256'), 'hex'), 32)::uuid AS id,
  left(encode(hmac(li."orderId"::text, s.secret, 'sha256'), 'hex'), 32)::uuid AS order_id,
  li."priceLookupKey" AS price_lookup_key,
  li.description,
  li.quantity,
  li.price,
  li."priceSubtotal" AS price_subtotal,
  li."discountAmount" AS discount_amount,
  li."taxAmount" AS tax_amount,
  date_trunc('hour', li."createdAt") AS created_at,
  date_trunc('hour', li."updatedAt") AS updated_at
FROM payments."orderLineItems" li
CROSS JOIN analytics_private.config s;
