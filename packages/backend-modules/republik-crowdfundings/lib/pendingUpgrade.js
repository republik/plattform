// Upgrades from a MONTHLY_ABO to a subscription of the payments module,
// see payments/lib/services/upgrade/LegacyMonthlyAboUpgradeSource.ts

// set on the Stripe subscription that ends because of an upgrade,
// see REPUBLIK_PAYMENTS_UPGRADE_REF in payments/lib/constants.ts
const UPGRADE_REF_METADATA_KEY = 'republik:payments:upgrade:id'

// same rule as SubscriptionUpgradeRepo.getUnresolvedSubscriptionUpgrades
const hasPendingUpgrade = async (membershipId, pgdb) =>
  (await pgdb.payments.subscription_upgrades.count({
    membership_id: membershipId,
    'status <>': ['resolved', 'canceled', 'initialized'], // not in
  })) > 0

module.exports = {
  UPGRADE_REF_METADATA_KEY,
  hasPendingUpgrade,
}
