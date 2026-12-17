CREATE OR REPLACE VIEW analytics.pledges AS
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
  date_trunc('hour', p."updatedAt") AS updated_at,
  -- price change 2027: AutoPay price pledge (inserted without payment; money
  -- only counts once a payment is linked – see analytics README)
  (p.payload ->> 'priceChange2027') IS NOT NULL AS price_change_2027
FROM public.pledges p
CROSS JOIN analytics_private.config s;
