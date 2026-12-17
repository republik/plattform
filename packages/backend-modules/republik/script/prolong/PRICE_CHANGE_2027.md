# Price change 2027 – legacy memberships (runbook)

Scripts in this folder, run on Heroku by a person. Prices: 240.– → 260.– for
renewals from **01.01.2027 00:00 Europe/Zurich**.

| What                                           | How                                                                                                      |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| AutoPay members (notified, regular)            | `priceChange2027AutoPayPledges.js` inserts a 260.– pledge (`prepare`)                                    |
| Opt-outs (Zendesk tags `preis`, `preiswunsch`) | same script, 240.– pledge (`keep`); manual prolong also shows 240.–                                      |
| Manual prolong (everyone else)                 | API job `price-change-2027:prolong-price` switches the PROLONG ABO option to 260.– on 01.01. 00:00–12:00 |
| Not notified                                   | stay at 240.– (no pledge; AutoPay keeps charging the old amount)                                         |

## Rules on Heroku

- A one-off dyno loses its files on exit. Run **plan → apply → verify in
  one `heroku run bash` session**, from a stable connection. Zendesk runs
  locally.
- If the session is lost mid-apply: nothing breaks (one transaction per
  membership). Start a new session and run all steps again; done memberships
  are skipped.
- Output (`~/price-change-2027-migration`) contains personal data; it is
  gone with the dyno. Show a file with `cat` if needed.
- Rollback without the plan file: `rollback --all`.

## 0. Before (once)

1. Deploy the branch (release runs the analytics migration).
2. Check the PROLONG option (read-only):
   ```
   heroku run --app api-republik-ch -- node packages/backend-modules/republik/script/prolong/priceChange2027ProlongPrice.js plan
   ```
   → the ABO option(s) marked `→` are at 24000.

## 1. AutoPay pledges – by 19.12. (at the latest 21.12. 23:00)

AutoPay notices for renewals on 01.01. go out from 22.12. 00:00.

Opt-out list (locally, files stay on your machine):

```
S=packages/backend-modules/republik/script/prolong
ZENDESK_SUBDOMAIN=<subdomain> ZENDESK_OAUTH_TOKEN=… node $S/priceChange2027ZendeskOptOuts.js > emails.txt
heroku run --app api-republik-ch --no-tty -x -- node $S/priceChange2027OptOutUserIds.js < emails.txt > optout-user-ids.txt
```

`missing <e-mail>` lines (exit 3): find the account by hand, add its user id
to `optout-user-ids.txt`. If such lines end up in the file, plan refuses it.

Pledges (one session):

```
heroku run --app api-republik-ch bash
S=packages/backend-modules/republik/script/prolong
cat > ~/optout-user-ids.txt        # paste the ids, then Ctrl-D
node $S/priceChange2027AutoPayPledges.js plan --opt-out ~/optout-user-ids.txt
node $S/priceChange2027AutoPayPledges.js apply  --plan ~/price-change-2027-migration/autopay-pledges-plan-<ts>.json
node $S/priceChange2027AutoPayPledges.js verify --plan ~/price-change-2027-migration/autopay-pledges-plan-<ts>.json
```

Check after plan: `prepare` / `keep` counts; `suggest failed` and
`template:` near 0. After verify: all `ok`.

Test first with `plan --limit 200` (shows the runtime).

## 2. Late opt-outs

Run step 1 again with a new opt-out list. An unpaid 260.– pledge of a new
opt-out is replaced by the 240.– pledge. Paid ones stay (refund 20.– by hand).

## 3. 01.01.2027 ~00:15

```
heroku run --app api-republik-ch -- node packages/backend-modules/republik/script/prolong/priceChange2027ProlongPrice.js plan
```

→ 26000. If not (job didn't run): `heroku run --app api-republik-ch bash`,
then `node $S/priceChange2027ProlongPrice.js apply`.

## 4. January

Run step 1 again after the December renewals (their next renewal is December
2027). In February: remove the job and add
`queue.unschedule('price-change-2027:prolong-price')` in `apps/api/server.js`.

## Rollback

Stop AutoPay first (it charges Stripe before it links the payment):

```
heroku ps --app api-republik-ch                     # note the scheduler count
heroku ps:scale scheduler=0 --app api-republik-ch
heroku run --app api-republik-ch bash
node $S/priceChange2027AutoPayPledges.js rollback --all   # or --plan <file>
exit
heroku ps:scale scheduler=1 --app api-republik-ch   # previous count
```

Only unpaid marked pledges are deleted. PROLONG price back to 240.–:
`priceChange2027ProlongPrice.js rollback --all` (after 01.01. 12:00, or
with the scheduler stopped – the job would switch it back).

## Staging (api-republik-love)

No notice mails there:
`plan --opt-out <file> --ignore-notices` (or `--no-opt-out`), then
`priceChange2027ProlongPrice.js apply --force` to see 260.– before 01.01.
Check `/angebote?package=PROLONG`: opt-out 240.–, regular 260.–.
