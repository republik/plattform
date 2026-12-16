-- Private helper schema for the analytics views. Only the owner can access it;
-- the views read it with the rights of their owner.
CREATE SCHEMA IF NOT EXISTS analytics_private;
REVOKE ALL ON SCHEMA analytics_private FROM PUBLIC;

-- hmac() for the pseudonymised IDs.
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Key for pseudonymised IDs in the analytics views: HMAC-SHA256 of the ID, first 128 bits as uuid.
-- Exactly one row. A new secret changes every pseudonym.
CREATE TABLE analytics_private.config (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  secret text NOT NULL
);
INSERT INTO analytics_private.config (secret)
VALUES (uuid_generate_v4()::text || uuid_generate_v4()::text);
