# @orbiting/backend-modules-analytics

Database views for internal analytics (e.g. in Metabase or dashboards). Tools connect with database users that can only read the `analytics` schema, called `analytics readers` below. The views in it contain no directly identifying personal data: no names, email addresses, street addresses or free text, and every person-related ID is pseudonymised.

The package contains the SQL migrations for the schemas `analytics` and `analytics_private` (`migrations/sql/`; the meta files are in `packages/backend-modules/migrations/migrations/`). All views are plain views: they read the source tables live.

## Schemas

| Schema                  | Content                 | Who can read it               |
| ----------------------- | ----------------------- | ----------------------------- |
| `analytics`             | Views for analytics     | analytics readers (read only) |
| `analytics_private`     | Pseudonymisation secret | DB owner and admins only      |
| `public`, `payments`, … | Source tables           | DB owner and admins only      |

## Migrations

### `analytics-private`

Creates the schema `analytics_private` and removes all rights of `PUBLIC` on it.

- **`analytics_private.config`**: exactly one row with the column `secret`, a random 72-character string (two `uuid_generate_v4()`). It's generated during the migration in each database, so nobody has to see or copy it. The table allows only one row (`id boolean PRIMARY KEY CHECK (id)`).

The down migration drops `analytics_private` together with the secret. A new secret produces new pseudonyms, so IDs saved in Metabase filters stop matching.

### `analytics-users`

Creates the view `analytics.users`.

| Column                                                   | Source                                                | Treatment                                                                                                                                                                     |
| -------------------------------------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                                                     | `users.id`                                            | pseudonymised                                                                                                                                                                 |
| `created_at`, `updated_at`, `deleted_at`, `onboarded_at` | timestamps                                            | unchanged                                                                                                                                                                     |
| `verified`, `has_public_profile`                         | flags                                                 | unchanged                                                                                                                                                                     |
| `birthyear`                                              | `users.birthyear`                                     | unchanged (exact year)                                                                                                                                                        |
| `gender`                                                 | `users.gender`                                        | `weiblich`, `männlich`, `NULL`, everything else (including free text) becomes `weiteres`                                                                                      |
| `gender_from_first_name`                                 | `statisticsNameSex` via the first word of `firstName` | only the estimated sex; the first name itself isn't output                                                                                                                    |
| `postal_region`                                          | `addresses.postalCode`                                | `CH-` prefix removed, only exactly 4 digits, last two digits set to `00` (8001 → 8000). No country filter: 4-digit postcodes from other countries (e.g. Austria) are included |
| `roles`                                                  | `users.roles`                                         | unchanged                                                                                                                                                                     |
| `is_internal`                                            | `users.id`                                            | `true` for the internal Jefferson account                                                                                                                                     |

Not included: email, first and last name, username, birthday, phone number, portrait, statement, biography, admin notes, access key, referral code, the address (apart from the postal region) and every other column not listed.

### `analytics-revenue`

Creates 20 plain views. They read the source tables live.

| View                                                                              | Source                                 | Removed or reduced                                                                                                                                                                           |
| --------------------------------------------------------------------------------- | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `memberships`                                                                     | `public.memberships`                   | voucher code; IDs pseudonymised                                                                                                                                                              |
| `membership_periods`                                                              | `public."membershipPeriods"`           | IDs pseudonymised                                                                                                                                                                            |
| `membership_types`                                                                | `public."membershipTypes"`             | reference table, real IDs                                                                                                                                                                    |
| `membership_cancellations`                                                        | `public."membershipCancellations"`     | free-text `reason`; only `category` stays                                                                                                                                                    |
| `pledges`                                                                         | `public.pledges`                       | `messageToClaimers`, `reason`, shipping address; `payload` reduced to `utm_*`, `referral_campaign`, `app_platform`, `app_version`                                                            |
| `pledge_options`                                                                  | `public."pledgeOptions"`               | IDs pseudonymised                                                                                                                                                                            |
| `pledge_payments`                                                                 | `public."pledgePayments"`              | IDs pseudonymised                                                                                                                                                                            |
| `payments`                                                                        | `public.payments`                      | `hrid`, `pspId`, `pspPayload`, `remindersSentAt`                                                                                                                                             |
| `packages`, `package_options`, `rewards`, `goodies`, `companies`, `crowdfundings` | `public`                               | reference tables, real IDs                                                                                                                                                                   |
| `subscriptions`                                                                   | `payments.subscriptions`               | `externalId`, `cancellationComment`, `cancellationFeedback`; `metadata` reduced to `utm_*`, campaign, discount, origin, trial and paywall fields. `cancellation_reason` is an enum and stays |
| `subscription_cancellations`                                                      | `payments."subscriptionCancellations"` | free-text `reason`; only `category` stays                                                                                                                                                    |
| `invoices`                                                                        | `payments.invoices`                    | `externalId`, `hrId`, `items`; `metadata` reduced to `utm_*`                                                                                                                                 |
| `charges`                                                                         | `payments.charges`                     | provider IDs; `payment_intent_id` pseudonymised                                                                                                                                              |
| `orders`                                                                          | `payments.orders`                      | provider IDs; `metadata` reduced as with `subscriptions`                                                                                                                                     |
| `order_line_items`                                                                | `payments."orderLineItems"`            | Stripe IDs; `description` is the product name from Stripe; IDs pseudonymised                                                                                                                 |

`utm_*` stands for the columns `utm_source`, `utm_medium`, `utm_campaign`, `utm_content` and `utm_term`; `subscriptions`, `orders` and `invoices` also have `utm_id`.

All enum columns are cast to `text` and all columns renamed to snake_case, so Metabase doesn't need quoting.

## How personal data is protected

### 1. Access only through the views

- Every tool connects with its own analytics reader: a database user with `USAGE` on `analytics` and `SELECT` on its views, and no rights on `public`, `payments`, `publikator` or `analytics_private`. These rights are database configuration managed by ops.
- Views are executed with the rights of their **owner** (the migration role). That's how they can read the source tables and the secret without analytics readers getting access to them.

### 2. Pseudonymised IDs

Every ID of a person-related row (user, membership, pledge, payment, subscription, invoice, order …), primary key as well as foreign key, goes through the same expression:

```sql
md5(<id>::text || s.secret)   -- with CROSS JOIN analytics_private.config s
```

- The same source ID always gives the same pseudonym, so joins between the views work (`analytics.memberships.user_id = analytics.users.id`).
- Without the secret, a known user or pledge ID (from the admin tool, a URL or an email) can't be turned into its pseudonym, and a pseudonym can't be turned back into the ID.
- Reference tables (packages, membership types, rewards, companies, crowdfundings) aren't personal data and keep their real IDs.

### 3. Column allowlist

Each view names its columns explicitly; no view uses `SELECT *`. New columns in the source tables therefore never appear in `analytics` automatically but need to added via migrations if relevant for analytics. Never included are:

- names, email addresses, usernames, phone numbers, birthdays, street addresses, cities
- free text: cancellation comments and feedback, `reason` fields, `messageToClaimers`, comment texts, free-text survey answers, mail log details
- voucher codes, payment provider IDs and payloads (`externalId`, `hrid`, `pspId`, `pspPayload`)
- whole JSON columns (`payload`, `metadata`): only individual, known keys are extracted (like utm\_\*)

### 4. Reduced quasi-identifiers

- Address only as postal region (two digits). Postal Codes with more than 4 digits are dropped. Inaccuracy is acceped.
- Gender bucketed into three values; free-text entries become `weiteres`.
- Birth year stays exact.

## Limits

Pseudonymised data is still personal data under data protection law (DSG/GDPR). These views don't make the data anonymous, and access to `analytics` must stay restricted to internal staff.

## Setup analytics readers

Access rights aren't part of the migrations. Each tool gets its own analytics reader `<reader>`, a database user with no other rights. As the user that runs the migrations:

```sql
GRANT USAGE ON SCHEMA analytics TO <reader>;
GRANT SELECT ON ALL TABLES IN SCHEMA analytics TO <reader>;
ALTER DEFAULT PRIVILEGES IN SCHEMA analytics GRANT SELECT ON TABLES TO <reader>;  -- views from later migrations
```

## Adding a new view

- Create a migration: `yarn migrate:create --dir packages/backend-modules/analytics/migrations/sql --name analytics-<name>`
- Name the view and its columns in snake_case.
- Name every column explicitly; no `SELECT *`.
- Pseudonymise every person-related ID (PK and FK) with `md5(<id>::text || s.secret)` and `CROSS JOIN analytics_private.config s`.
- No free text, no contact data, no provider IDs. Extract only known keys from JSON columns.
- Run the checks below.
