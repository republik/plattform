-- Users without directly identifying data. IDs are pseudonymised with the secret in analytics_private.config.
-- Timestamps truncated to the hour.
CREATE VIEW analytics.users AS
SELECT
  left(encode(hmac(u.id::text, s.secret, 'sha256'), 'hex'), 32)::uuid AS id,
  date_trunc('hour', u."createdAt") AS created_at,
  date_trunc('hour', u."updatedAt") AS updated_at,
  date_trunc('hour', u."deletedAt") AS deleted_at,
  date_trunc('hour', u.onboarded) AS onboarded_at,
  u.verified,
  u."hasPublicProfile" AS has_public_profile,
  u.birthyear,
  u.roles
FROM public.users u
CROSS JOIN analytics_private.config s
