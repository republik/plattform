-- Users without directly identifying data. IDs are pseudonymised with the secret in analytics_private.config.
-- Address only as postal region: a 4-digit postcode with the last two digits set to 00 (8001 -> 8000).
-- There is no country filter, so 4-digit postcodes from other countries (e.g. Austria) are included.
-- Gender bucketed (free-text entries become 'weiteres').
CREATE VIEW analytics.users AS
SELECT
  md5(u.id::text || s.secret) AS id,
  u."createdAt" AS created_at,
  u."updatedAt" AS updated_at,
  u."deletedAt" AS deleted_at,
  u.onboarded AS onboarded_at,
  u.verified,
  u."hasPublicProfile" AS has_public_profile,
  u.birthyear,
  CASE
    WHEN u.gender IS NULL THEN NULL
    WHEN u.gender IN ('weiblich', 'männlich') THEN u.gender
    ELSE 'weiteres'
  END AS gender,
  sns.sex AS gender_from_first_name,
  CASE WHEN plz.code ~ '^[0-9]{4}$' THEN left(plz.code, 2) || '00' END AS postal_region,
  u.roles,
  u.id = 'f0512927-7e03-4ecc-b14f-601386a2a249' AS is_internal
FROM public.users u
CROSS JOIN analytics_private.config s
LEFT JOIN public.addresses a ON a.id = u."addressId"
LEFT JOIN LATERAL (
  SELECT regexp_replace(trim(a."postalCode"), '^CH[\s-]*', '', 'i') AS code
) plz ON true
LEFT JOIN public."statisticsNameSex" sns
  ON sns."firstName" = split_part(trim(u."firstName"), ' ', 1);
