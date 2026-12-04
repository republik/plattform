-- Upgrades can originate from a legacy membership (MONTHLY_ABO) instead of a
-- payments.subscriptions row.
ALTER TABLE payments.subscription_upgrades
  ADD COLUMN membership_id uuid REFERENCES public.memberships(id);

-- NOT VALID: only enforced for new/updated rows, existing rows are not checked
ALTER TABLE payments.subscription_upgrades
  ADD CONSTRAINT subscription_upgrades_source_check
  CHECK (subscription_id IS NOT NULL OR membership_id IS NOT NULL) NOT VALID;

CREATE INDEX subscription_upgrades_membership_id_idx
  ON payments.subscription_upgrades (membership_id);
