DROP INDEX payments.subscription_upgrades_membership_id_idx;

ALTER TABLE payments.subscription_upgrades
  DROP CONSTRAINT subscription_upgrades_source_check;

ALTER TABLE payments.subscription_upgrades DROP COLUMN membership_id;
