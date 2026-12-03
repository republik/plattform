#!/usr/bin/env node
/**
 * Price change 2027: review of the recipient segments before sending
 * (read-only: SELECTs only, sends nothing, writes nothing).
 *
 *   node script/sendMailsToSegment/priceChange2027Review.js
 *   node script/sendMailsToSegment/priceChange2027Review.js --json > review.json
 *
 * Prints per interval (yearly / monthly):
 *   - recipients: addresses and subscriptions the send scripts would mail
 *   - included / excluded subscriptions by reason (overview, query 10)
 *   - consistency check: segment (send scripts) == overview "included"
 *   - addresses in both segments (would get both mails)
 *   - mails already sent (mailLog) for the real templates and test sends
 * Exit code 1 if a consistency check fails.
 */
require('@orbiting/backend-modules-env').config()

const yargs = require('yargs')
const PgDb = require('@orbiting/backend-modules-base/lib/PgDb')

const { getSegment, INTERVALS } = require('./lib/priceChange2027Segments')
const { getOverview } = require('./lib/priceChange2027Overview')

const TEMPLATES = {
  yearly: 'price_change_2027_yearly_notice',
  monthly: 'price_change_2027_monthly_notice',
}

const argv = yargs
  .option('json', { type: 'boolean', default: false })
  .help().argv

const sum = (rows, key) => rows.reduce((acc, r) => acc + Number(r[key]), 0)
const pad = (s, n) => String(s).padEnd(n)
const num = (n) => String(Number(n).toLocaleString('de-CH')).padStart(8)

PgDb.connect()
  .then(async (pgdb) => {
    const [overview, ...segments] = await Promise.all([
      getOverview(pgdb),
      ...INTERVALS.map((interval) => getSegment(pgdb, interval)),
    ])
    const segmentByInterval = Object.fromEntries(
      INTERVALS.map((interval, i) => [interval, segments[i]]),
    )

    const mailLog = await pgdb.query(
      `SELECT type, status, count(*) AS count
       FROM public."mailLog"
       WHERE type = ANY(:types)
       GROUP BY 1, 2`,
      {
        types: Object.values(TEMPLATES).flatMap((t) => [t, `${t}_test`]),
      },
    )

    const report = { intervals: {}, checks: [], bothSegments: 0 }

    for (const interval of INTERVALS) {
      const rows = overview.filter((r) => r.billing_interval === interval)
      const included = rows.filter((r) => r.reason.startsWith('included'))
      const excluded = rows.filter((r) => !r.reason.startsWith('included'))
      const segment = segmentByInterval[interval]
      const segmentSubs = sum(segment, 'subscriptions')
      const overviewSubs = sum(included, 'subscriptions')
      const template = TEMPLATES[interval]
      const sent = (type) =>
        mailLog
          .filter(
            (r) => r.type === type && ['SENT', 'SCHEDULED'].includes(r.status),
          )
          .reduce((acc, r) => acc + Number(r.count), 0)

      const ok = segmentSubs === overviewSubs
      report.checks.push({
        check: `${interval}: segment subscriptions == overview included`,
        ok,
        segment: segmentSubs,
        overview: overviewSubs,
      })

      report.intervals[interval] = {
        recipients: segment.length,
        subscriptions: segmentSubs,
        recipientsBySystem: segment.reduce((acc, r) => {
          const key = [...r.systems].sort().join('+')
          acc[key] = (acc[key] || 0) + 1
          return acc
        }, {}),
        included: included.map(({ system, reason, subscriptions }) => ({
          system,
          reason,
          subscriptions: Number(subscriptions),
        })),
        excluded: excluded.map(({ system, reason, subscriptions }) => ({
          system,
          reason,
          subscriptions: Number(subscriptions),
        })),
        excludedTotal: sum(excluded, 'subscriptions'),
        alreadySent: sent(template),
        testSent: sent(`${template}_test`),
      }
    }

    const yearly = new Set(segmentByInterval.yearly.map((r) => r.email))
    report.bothSegments = segmentByInterval.monthly.filter((r) =>
      yearly.has(r.email),
    ).length

    await pgdb.close()

    if (argv.json) {
      console.log(JSON.stringify(report, null, 2))
    } else {
      for (const interval of INTERVALS) {
        const r = report.intervals[interval]
        console.log(`\n=== ${interval.toUpperCase()} – ${TEMPLATES[interval]}`)
        console.log(
          `recipients: ${r.recipients} address(es) for ${r.subscriptions} subscription(s)`,
          r.recipientsBySystem,
        )
        console.log('included:')
        r.included.forEach((row) =>
          console.log(
            `  ${pad(row.system, 7)} ${pad(row.reason, 50)} ${num(
              row.subscriptions,
            )}`,
          ),
        )
        console.log(`excluded (${r.excludedTotal}):`)
        r.excluded.forEach((row) =>
          console.log(
            `  ${pad(row.system, 7)} ${pad(row.reason, 50)} ${num(
              row.subscriptions,
            )}`,
          ),
        )
        console.log(
          `mailLog: ${r.alreadySent} sent, ${r.testSent} test send(s)`,
        )
      }
      console.log(
        `\naddresses in both segments (get both mails): ${report.bothSegments}`,
      )
      console.log('\nchecks:')
      report.checks.forEach((c) =>
        console.log(
          `  ${c.ok ? 'OK  ' : 'FAIL'} ${c.check} (${c.segment} vs ${
            c.overview
          })`,
        ),
      )
    }

    if (report.checks.some((c) => !c.ok)) {
      process.exitCode = 1
    }
  })
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
