#!/usr/bin/env node
/**
 * Writes the recipient lists for the price change 2027 notices (read-only:
 * runs a SELECT, writes files, sends nothing).
 *
 * Usage:
 *   node script/sendMailsToSegment/priceChange2027Recipients.js --interval yearly
 *   node script/sendMailsToSegment/priceChange2027Recipients.js --interval monthly --out ./lists --batch-size 4000
 *
 * On Heroku (files on the dyno are lost after the run), print to stdout:
 *   heroku run --app $APP --no-tty -x -- node packages/backend-modules/mail/script/sendMailsToSegment/priceChange2027Recipients.js --interval yearly --stdout > yearly.txt
 *
 * Output: <out>/price-change-2027-<interval>-001.txt, -002.txt, … (one address
 * per line), to be passed to priceChange2027YearlyNotice.js /
 * priceChange2027MonthlyNotice.js. The send scripts check every address
 * against the same segment again at send time, so a list that is outdated or
 * meant for the other interval only ever mails eligible members.
 */
require('@orbiting/backend-modules-env').config()

const yargs = require('yargs')
const fs = require('fs')
const path = require('path')
const PgDb = require('@orbiting/backend-modules-base/lib/PgDb')

const { getSegment, INTERVALS } = require('./lib/priceChange2027Segments')

const argv = yargs
  .option('interval', { choices: INTERVALS, demandOption: true })
  .option('out', { default: '.' })
  .option('batch-size', { default: 4000, type: 'number' })
  // Heroku: the dyno's filesystem is gone after the run → print the
  // addresses to stdout instead and redirect locally (summary lines start
  // with "#", the send scripts ignore them)
  .option('stdout', { type: 'boolean', default: false })
  .help()
  .version().argv

PgDb.connect()
  .then(async (pgdb) => {
    const rows = await getSegment(pgdb, argv.interval)
    await pgdb.close()

    const subscriptions = rows.reduce(
      (sum, r) => sum + Number(r.subscriptions),
      0,
    )
    const bySystem = rows.reduce((acc, r) => {
      const key = [...r.systems].sort().join('+')
      acc[key] = (acc[key] || 0) + 1
      return acc
    }, {})
    const summary = [
      `${argv.interval}: ${rows.length} address(es), ${subscriptions} subscription(s)/membership(s)`,
      `addresses by system: ${JSON.stringify(bySystem)}`,
    ]

    if (argv.stdout) {
      summary.forEach((line) => console.log(`# ${line}`))
      rows.forEach((r) => console.log(r.email))
      return
    }

    summary.forEach((line) => console.log(line))

    fs.mkdirSync(argv.out, { recursive: true })
    const emails = rows.map((r) => r.email)
    const files = []
    for (let i = 0; i < emails.length; i += argv.batchSize) {
      const file = path.join(
        argv.out,
        `price-change-2027-${argv.interval}-${String(files.length + 1).padStart(
          3,
          '0',
        )}.txt`,
      )
      fs.writeFileSync(
        file,
        emails.slice(i, i + argv.batchSize).join('\n') + '\n',
      )
      files.push(file)
    }
    console.log(`wrote ${files.length} file(s):\n${files.join('\n')}`)
  })
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
