-- a view column can't be dropped with CREATE OR REPLACE
DROP VIEW analytics.pledges;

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
