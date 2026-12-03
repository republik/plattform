#!/usr/bin/env node
/**
 * Price change 2027: notice to monthly subscribers (22 → 24).
 *
 * Recipients: generate the lists with
 *   node script/sendMailsToSegment/priceChange2027Recipients.js --interval monthly
 * Every address is checked against the "monthly" segment again before sending;
 * addresses outside it are skipped.
 *
 * Usage:
 *   node script/sendMailsToSegment/priceChange2027MonthlyNotice.js batch-*.txt             # dry run
 *   node script/sendMailsToSegment/priceChange2027MonthlyNotice.js batch-*.txt --no-dry-run
 *   cat emails.txt | node script/sendMailsToSegment/priceChange2027MonthlyNotice.js        # one batch on stdin
 *
 * Re-run the same command until nothing is sent anymore: addresses which
 * already received the mail are skipped (--once-for, default).
 *
 * Text: templates/price_change_2027_monthly_notice.html
 */
require('@orbiting/backend-modules-env').config()

require('./lib/runNoticeScript')({
  templateName: 'price_change_2027_monthly_notice',
  subject: 'Neuer Preis Ihres Monatsabos',
  fromEmail: 'kontakt@republik.ch',
  fromName: 'Republik',
  segment: 'monthly',
})
