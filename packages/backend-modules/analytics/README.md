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

Creates the schema `analytics_private` and removes all rights of `PUBLIC` on it. Installs the extension `pgcrypto` if it's missing (for `hmac()`).

- **`analytics_private.config`**: exactly one row with the column `secret`, a random 72-character string (two `uuid_generate_v4()`). It's generated during the migration in each database, so nobody has to see or copy it. The table allows only one row (`id boolean PRIMARY KEY CHECK (id)`).

The down migration drops `analytics_private` together with the secret. A new secret produces new pseudonyms, so IDs saved in Metabase filters stop matching.

### `analytics-users`

Creates the view `analytics.users`.

| Column                                                   | Source            | Treatment              |
| -------------------------------------------------------- | ----------------- | ---------------------- |
| `id`                                                     | `users.id`        | pseudonymised          |
| `created_at`, `updated_at`, `deleted_at`, `onboarded_at` | timestamps        | truncated to the hour  |
| `verified`, `has_public_profile`                         | flags             | unchanged              |
| `birthyear`                                              | `users.birthyear` | unchanged (exact year) |
| `roles`                                                  | `users.roles`     | unchanged              |

Not included: email, first and last name, username, birthday, gender, phone number, portrait, statement, biography, admin notes, access key, referral code, the address (including the postal code) and every other column not listed.

### `analytics-revenue`

Creates 21 views.

| View                                                                              | Source                                 | Removed or reduced                                                                                                                                                                                      |
| --------------------------------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `memberships`                                                                     | `public.memberships`                   | voucher code; IDs pseudonymised                                                                                                                                                                         |
| `membership_periods`                                                              | `public."membershipPeriods"`           | IDs pseudonymised                                                                                                                                                                                       |
| `membership_types`                                                                | `public."membershipTypes"`             | reference table, real IDs                                                                                                                                                                               |
| `membership_cancellations`                                                        | `public."membershipCancellations"`     | free-text `reason`; only `category` stays                                                                                                                                                               |
| `pledges`                                                                         | `public.pledges`                       | `messageToClaimers`, `reason`, shipping address; `payload` reduced to `utm_*`, `referral_campaign`, `app_platform`, `app_version`                                                                       |
| `pledge_options`                                                                  | `public."pledgeOptions"`               | IDs pseudonymised                                                                                                                                                                                       |
| `pledge_payments`                                                                 | `public."pledgePayments"`              | IDs pseudonymised                                                                                                                                                                                       |
| `payments`                                                                        | `public.payments`                      | `hrid`, `pspId`, `pspPayload`, `remindersSentAt`                                                                                                                                                        |
| `packages`, `package_options`, `rewards`, `goodies`, `companies`, `crowdfundings` | `public`                               | reference tables, real IDs                                                                                                                                                                              |
| `subscriptions`                                                                   | `payments.subscriptions`               | `externalId`, `cancellationComment`, `cancellationFeedback`; `metadata` reduced to `utm_*`, campaign, discount, origin, trial and paywall fields. `cancellation_reason` is an enum and stays            |
| `subscription_cancellations`                                                      | `payments."subscriptionCancellations"` | free-text `reason`; only `category` stays                                                                                                                                                               |
| `invoices`                                                                        | `payments.invoices`                    | `externalId`, `hrId`, `items`, `discounts`; `metadata` reduced to `utm_*`                                                                                                                               |
| `invoice_discounts`                                                               | `payments.invoices.discounts`          | one row per discount, only coupon fields: `coupon_name`, `coupon_campaign`, `amount_off` (in Rappen), `percent_off`, `currency`, `duration`, `duration_in_months`. No Stripe IDs, no start or end times |
| `charges`                                                                         | `payments.charges`                     | provider IDs; `payment_intent_id` pseudonymised                                                                                                                                                         |
| `orders`                                                                          | `payments.orders`                      | provider IDs; `payment_intent_id` pseudonymised; `metadata` reduced as with `subscriptions`                                                                                                             |
| `order_line_items`                                                                | `payments."orderLineItems"`            | Stripe IDs; `description` is the product name from Stripe; IDs pseudonymised                                                                                                                            |

`utm_*` stands for the columns `utm_source`, `utm_medium`, `utm_campaign`, `utm_content` and `utm_term`; `subscriptions`, `orders` and `invoices` also have `utm_id`.

All timestamps are truncated to the hour (see «Timestamps truncated to the hour» below). `analytics.payments.due_date` is a date without a time and stays as it is.

All enum columns are cast to `text` and all columns renamed to snake_case, so Metabase doesn't need quoting.

### `analytics-pledges-price-change-2027`

Adds the column `price_change_2027` (boolean, at the end) to `analytics.pledges`. It is `true` for the PROLONG pledges inserted for the price change 2027 (`payload.priceChange2027`, script `packages/backend-modules/republik/script/prolong/priceChange2027AutoPayPledges.js`). These pledges have status `SUCCESSFUL` and a total (260.–, opt-out 240.–) **before** anything is paid: AutoPay links the payment at the member's next renewal. So when you sum pledge totals, exclude them (`NOT price_change_2027`) or only count pledges with a row in `pledge_payments`. Sums over `payments` are not affected.

## How personal data is protected

### 1. Access only through the views

- Every tool connects with its own analytics reader: a database user with `USAGE` on `analytics` and `SELECT` on its views, and no rights on `public`, `payments`, `publikator` or `analytics_private`. These rights are database configuration managed by ops.
- Views are executed with the rights of their **owner** (the migration role). That's how they can read the source tables and the secret without analytics readers getting access to them.

### 2. Pseudonymised IDs

Every ID of a person-related row (user, membership, pledge, payment, subscription, invoice, order …), primary key as well as foreign key, goes through the same expression:

```sql
left(encode(hmac(<id>::text, s.secret, 'sha256'), 'hex'), 32)::uuid   -- with CROSS JOIN analytics_private.config s
```

`hmac()` comes from the `pgcrypto` extension. The result is an HMAC-SHA256 of the ID with the secret as key, shortened to its first 128 bits and typed as `uuid`, like the source IDs.

- The same source ID always gives the same pseudonym, so joins between the views work (`analytics.memberships.user_id = analytics.users.id`).
- Without the secret, a known user or pledge ID (from the admin tool, a URL or an email) can't be turned into its pseudonym, and a pseudonym can't be turned back into the ID.
- Reference tables (packages, package options, membership types, rewards, goodies, companies, crowdfundings) aren't personal data and keep their real IDs.

### 3. Column allowlist

Each view names its columns explicitly; no view uses `SELECT *`. New columns in the source tables therefore never appear in `analytics` automatically but need to be added via migrations if relevant for analytics. Never included are:

- names, email addresses, usernames, phone numbers, birthdays, street addresses, cities
- free text: cancellation comments and feedback, `reason` fields, `messageToClaimers`, comment texts, free-text survey answers, mail log details
- voucher codes, payment provider IDs and payloads (`externalId`, `hrid`, `pspId`, `pspPayload`)
- whole JSON columns (`payload`, `metadata`, `discounts`): only individual, known keys are extracted (like utm\_\* or the coupon fields in `invoice_discounts`)

### 4. Reduced quasi-identifiers

- `analytics.users` contains no gender and no address data.
- Birth year stays exact.

### 5. Timestamps truncated to the hour

Every timestamp column (`created_at`, `updated_at`, `deleted_at`, `begin_date`, `canceled_at` …) goes through `date_trunc('hour', <column>)`, in person-related views and reference tables alike.

- An exact time (a pledge at 14:03:27) can be matched against other sources such as email or payment receipts, server logs or a person's own account. Rounded to the hour, many rows share the same value.
- Analyses by day, week or month give the same results as before. Durations shorter than an hour (e.g. from pledge to payment) can't be measured any more.
- Filters on these columns can't use the indexes of the source tables, because they compare against a computed value.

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
- Pseudonymise every person-related ID (PK and FK) with `left(encode(hmac(<id>::text, s.secret, 'sha256'), 'hex'), 32)::uuid` and `CROSS JOIN analytics_private.config s`.
- No free text, no contact data, no provider IDs. Extract only known keys from JSON columns.
- Truncate every timestamp column to the hour: `date_trunc('hour', <column>) AS <name>`.
