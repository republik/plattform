# Price change 2027 – notice mails (runbook)

Two mails: `price_change_2027_yearly_notice` (240 → 260) and
`price_change_2027_monthly_notice` (22 → 24). Recipient rules:
`lib/priceChange2027Segments.js` (sending), `lib/priceChange2027Overview.js`
(review), queries 3 and 10 in
`packages/backend-modules/payments/scripts/price-change-2027-affected-users.sql`.
Change a rule → change it in all three.

Everything runs on Heroku (production env, `NODE_ENV=production`, no
`.env` needed). Scripts and templates must be **deployed** first.
Run all commands from the repo root.

```sh
APP=<api app>            # staging: api-republik-love
S=packages/backend-modules/mail/script/sendMailsToSegment
mkdir -p packages/backend-modules/mail/lists   # gitignored
```

## 1. Review (read-only)

```sh
heroku run --app $APP --no-tty -x -- node $S/priceChange2027Review.js
```

Both checks must be `OK`. Numbers plausible?

## 2. Recipient lists (read-only)

The dyno's filesystem is lost after the run, so the lists come back on stdout:

```sh
L=packages/backend-modules/mail/lists
heroku run --app $APP --no-tty -x -- node $S/priceChange2027Recipients.js --interval yearly  --stdout > $L/yearly.txt
heroku run --app $APP --no-tty -x -- node $S/priceChange2027Recipients.js --interval monthly --stdout > $L/monthly.txt
grep '^#' $L/yearly.txt; grep -c '@' $L/yearly.txt   # summary + number of addresses
# Heroku may print dyno boot lines (e.g. "Detected 512 MB available memory …")
# into the file – the send scripts ignore every line that is not an address.
```

Optional: split into batches of 4000 (one `heroku run` per batch). macOS
`split` can't add a suffix – use GNU split from nix (`nix shell` puts GNU
coreutils first on the PATH, so `split` inside it is the GNU one):

```sh
grep '@' $L/yearly.txt  | nix shell nixpkgs#coreutils -c split -l 4000 -d -a 2 --additional-suffix=.txt - $L/yearly-
grep '@' $L/monthly.txt | nix shell nixpkgs#coreutils -c split -l 4000 -d -a 2 --additional-suffix=.txt - $L/monthly-
wc -l $L/yearly-*.txt $L/monthly-*.txt
```

(`grep '@'` keeps only address lines, so every batch has 4000 addresses –
except the last one, which has the rest; → `yearly-00.txt`, `yearly-01.txt`, …)

## 3. Test send (one @republik.ch address, subject `[TEST]`, own mailLog type)

```sh
heroku run --app $APP --no-tty -x -- node $S/priceChange2027YearlyNotice.js  --test-to <you>@republik.ch --no-dry-run
heroku run --app $APP --no-tty -x -- node $S/priceChange2027MonthlyNotice.js --test-to <you>@republik.ch --no-dry-run
```

## 4. Dry run (stdin = one batch)

```sh
heroku run --app $APP --no-tty -x -- node $S/priceChange2027YearlyNotice.js < $L/yearly-00.txt | tail -20
```

Expect: `Segment "yearly": N address(es) currently eligible`, no
`skipping … not in segment`.

## 5. Send

```sh
for f in $L/yearly-*.txt; do
  heroku run --app $APP --no-tty -x -- node $S/priceChange2027YearlyNotice.js --no-dry-run < "$f" | tee "$f.log"
done
```

Same for monthly. If the connection drops: run the same command again –
addresses that already received the mail are skipped (mailLog).

## 6. Afterwards

Run the review again: `mailLog … sent` == recipients. Delete the lists.
