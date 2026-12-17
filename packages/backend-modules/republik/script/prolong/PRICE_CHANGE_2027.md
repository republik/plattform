# Price change 2027 – legacy memberships (runbook)

240.– → 260.– for renewals from **01.01.2027 00:00 Europe/Zurich**. Run by a
person; Heroku scripts via `heroku run --no-tty`, input on stdin, output on
stdout (files stay on your machine).

| Who                                       | What                                                                                       |
| ----------------------------------------- | ------------------------------------------------------------------------------------------ |
| AutoPay, notified, regular                | `priceChange2027AutoPayPledges.js` → 260.– pledge (`prepare`)                              |
| Opt-outs (Zendesk `preis`, `preiswunsch`) | same script → 240.– pledge (`keep`); manual prolong shows 240.–                            |
| Manual prolong                            | API job `price-change-2027:prolong-price` → PROLONG ABO option 260.– on 01.01. 00:00–12:00 |
| Not notified                              | stay at 240.–                                                                              |

```
APP=api-republik-ch
S=packages/backend-modules/republik/script/prolong
H="heroku run --app $APP --no-tty -x --"
```

`heroku run` mixes logs and Heroku messages into stdout. The scripts only
read back their data lines (`{"t":…`) and refuse truncated input. Keep all
output files (they contain user ids), delete them when done.

## 0. Before

Deploy the branch (release runs the analytics migration), then:

```
$H node $S/priceChange2027ProlongPrice.js plan      # ABO option(s) → at 24000
```

## 1. Opt-out list (locally + Heroku)

```
ZENDESK_SUBDOMAIN=<subdomain> ZENDESK_OAUTH_TOKEN=… node $S/priceChange2027ZendeskOptOuts.js > emails.txt
$H node $S/priceChange2027OptOutUserIds.js < emails.txt > mapped.txt
grep '^missing ' mapped.txt                        # find these accounts by hand
grep -E '^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$' mapped.txt > optout-user-ids.txt
```

Add the user ids found by hand to `optout-user-ids.txt`. Don't change the
file between plan and apply (apply uses the list stored in the plan).

## 2. AutoPay pledges – by 19.12. (at the latest 21.12. 23:00)

AutoPay notices for renewals on 01.01. go out from 22.12. 00:00.

```
$H node $S/priceChange2027AutoPayPledges.js plan --opt-out - --limit 200 < optout-user-ids.txt > plan-test.out   # runtime
$H node $S/priceChange2027AutoPayPledges.js plan --opt-out - < optout-user-ids.txt > plan.out
$H node $S/priceChange2027AutoPayPledges.js apply --plan - --confirm "PREISE 2027 AUTOPAY PLEDGES" < plan.out > apply.out
$H node $S/priceChange2027AutoPayPledges.js verify --plan - < plan.out > verify.out
```

- plan: read the summary at the end of `plan.out` – `prepare` / `keep`
  counts, `suggest failed` and `template:` near 0.
- apply: one transaction per membership. If it breaks off, run plan + apply
  again (done memberships are skipped). Plan must be < 24 h old.
- verify: all `ok`.
- Rows as TSV: `grep '^{"t":"row"' plan.out | jq -r '[.action,.reason,.membershipId]|@tsv'`

## 3. Late opt-outs

Steps 1 + 2 again with the new list. An unpaid 260.– pledge of a new opt-out
is replaced by the 240.– pledge; paid ones stay (refund 20.– by hand).

## 4. 01.01.2027 ~00:15

```
$H node $S/priceChange2027ProlongPrice.js plan      # → 26000
```

If still 24000: `$H node $S/priceChange2027ProlongPrice.js apply --confirm "PREISE 2027 PROLONG 260"`

## 5. January / February

Step 2 again after the December renewals. February: remove the job, add
`queue.unschedule('price-change-2027:prolong-price')` in `apps/api/server.js`.

## Rollback

AutoPay charges Stripe before it links the payment – stop it first:

```
heroku ps --app $APP                                # note the scheduler count
heroku ps:scale scheduler=0 --app $APP
$H node $S/priceChange2027AutoPayPledges.js rollback --plan - --confirm "PREISE 2027 AUTOPAY PLEDGES ROLLBACK" < plan.out > rollback.out
#   or: rollback --all (every unpaid marked pledge)
heroku ps:scale scheduler=<count> --app $APP
```

Only unpaid marked pledges are deleted. PROLONG price back to 240.–:
`priceChange2027ProlongPrice.js rollback --confirm "PREISE 2027 PROLONG ROLLBACK 240"`
(refused 01.01. 00:00–12:00 while the job switches; stopping the scheduler
also stops the job).

## Staging (APP=api-republik-love)

No notice mails there: `plan --opt-out - --ignore-notices` (or
`--no-opt-out`), then `priceChange2027ProlongPrice.js apply --force --confirm "PREISE 2027 PROLONG 260"`.
Check `/angebote?package=PROLONG`: opt-out 240.–, regular 260.–.
