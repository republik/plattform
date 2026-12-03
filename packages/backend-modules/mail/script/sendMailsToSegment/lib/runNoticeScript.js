/**
 * Shared runner for one-off notices sent to a list of email addresses
 * (batch files as arguments, or one batch on stdin). Used by
 * priceChange2027YearlyNotice.js and priceChange2027MonthlyNotice.js.
 *
 * Dry run by default (--no-dry-run sends). Each address receives a
 * template only once (--once-for, default; mailLog type = template name), so
 * re-run the same command until nothing is sent anymore.
 * Refuses to send while template or subject contain a TODO_ placeholder.
 */
const yargs = require('yargs')
const PgDb = require('@orbiting/backend-modules-base/lib/PgDb')
const fs = require('fs')
const rw = require('rw')

const sendMailsToSegment = require('../../../lib/sendMailsToSegment')
const { getTemplates } = require('../../../lib/sendMailTemplate')
const { getSegment } = require('./priceChange2027Segments')

const PLACEHOLDER = 'TODO_'

module.exports = ({
  templateName: TEMPLATE_NAME,
  subject: SUBJECT,
  fromEmail: FROM_EMAIL = 'kontakt@republik.ch',
  fromName: FROM_NAME = 'Republik',
  // optional: only addresses in this segment (see priceChange2027Segments.js)
  // are ever mailed; everything else in the batch files is skipped
  segment: SEGMENT,
}) => {
  const argv = yargs
    .option('dry-run', { default: true })
    .option('once-for', { default: true })
    // test send: one internal address, no segment check, no onceFor,
    // subject prefixed with [TEST]; still needs --no-dry-run to send
    .option('test-to', { type: 'string' })
    .help()
    .version().argv

  PgDb.connect()
    .then(async (pgdb) => {
      const { html } = await getTemplates(TEMPLATE_NAME)
      const hasPlaceholder =
        !html || html.includes(PLACEHOLDER) || SUBJECT.includes(PLACEHOLDER)

      if (hasPlaceholder) {
        if (!argv.dryRun) {
          throw new Error(
            `Refusing to send: template "${TEMPLATE_NAME}" is missing or subject/template still contain ${PLACEHOLDER} placeholders.`,
          )
        }
        console.warn(
          `WARNING: template/subject still contain ${PLACEHOLDER} placeholders, a real run would be refused.`,
        )
      }

      const TEST_TO = argv.testTo && argv.testTo.trim()
      if (argv.testTo !== undefined) {
        if (!/^[^@\s]+@republik\.ch$/i.test(TEST_TO || '')) {
          throw new Error(
            '--test-to only accepts a single @republik.ch address',
          )
        }
        if (argv._.length) {
          throw new Error('--test-to does not take batch files')
        }
        console.warn(`TEST run: only ${TEST_TO}, subject prefixed with [TEST]`)
      }
      const subject = TEST_TO ? `[TEST] ${SUBJECT}` : SUBJECT
      const onceFor = TEST_TO ? false : argv.onceFor
      // test sends are logged under their own mailLog type, so they never
      // count as "already sent" for the real run
      const logType = TEST_TO ? `${TEMPLATE_NAME}_test` : TEMPLATE_NAME

      if (argv.dryRun) {
        console.warn('In dry-run mode. Use --no-dry-run to send emails.')
      }
      if (onceFor) {
        console.log(
          'onceFor set: each address receives this email only once. Use --no-once-for to override.',
        )
      }

      let segmentEmails = null
      if (SEGMENT && !TEST_TO) {
        const rows = await getSegment(pgdb, SEGMENT)
        segmentEmails = new Set(rows.map((r) => r.email))
        console.log(
          `Segment "${SEGMENT}": ${segmentEmails.size} address(es) currently eligible`,
        )
        if (!segmentEmails.size) {
          throw new Error(
            `Segment "${SEGMENT}" is empty, refusing to continue.`,
          )
        }
      }

      // batch files as arguments (e.g. batches of 4000), or one batch on stdin
      const files = argv._.map(String)
      const batches = TEST_TO
        ? [{ name: 'test', input: TEST_TO }]
        : files.length
        ? files.map((file) => ({
            name: file,
            input: fs.readFileSync(file, 'utf8'),
          }))
        : [{ name: 'stdin', input: rw.readFileSync('/dev/stdin', 'utf8') }]

      // one address per line; "#" lines (summary of
      // priceChange2027Recipients.js --stdout) and other non-address lines
      // (e.g. Heroku dyno boot messages on stdout) are ignored
      const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
      const parse = (input, name) => {
        const lines = (input || '')
          .split('\n')
          .map((line) => line.trim())
          .filter((line) => line && !line.startsWith('#'))
        const ignored = lines.filter((line) => !EMAIL.test(line))
        if (ignored.length) {
          console.warn(
            `Batch ${name}: ignoring ${
              ignored.length
            } line(s) that are not an address: ${ignored
              .slice(0, 3)
              .map((line) => JSON.stringify(line.slice(0, 80)))
              .join(', ')}`,
          )
        }
        return [...new Set(lines.filter((line) => EMAIL.test(line)))]
      }

      let parsed = 0
      let skipped = 0
      let total = 0
      let notSent = 0
      for (const [index, batch] of batches.entries()) {
        let emails = parse(batch.input, batch.name)
        parsed += emails.length
        if (segmentEmails) {
          const outside = emails.filter(
            (email) => !segmentEmails.has(email.toLowerCase()),
          )
          if (outside.length) {
            console.warn(
              `Batch ${batch.name}: skipping ${
                outside.length
              } address(es) not in segment "${SEGMENT}" (e.g. ${outside
                .slice(0, 5)
                .join(', ')})`,
            )
            skipped += outside.length
            emails = emails.filter((email) =>
              segmentEmails.has(email.toLowerCase()),
            )
          }
        }
        if (!emails.length) {
          console.warn(`Batch ${batch.name}: no address to mail, skipping`)
          continue
        }
        total += emails.length
        console.log(
          `Batch ${index + 1}/${batches.length} (${batch.name}): ${
            emails.length
          } address(es)`,
        )

        await sendMailsToSegment(
          emails,
          {
            subject,
            templateName: TEMPLATE_NAME,
            logType,
            fromEmail: FROM_EMAIL,
            fromName: FROM_NAME,
          },
          pgdb,
          { dryRun: argv.dryRun, onceFor },
        )

        if (!argv.dryRun) {
          // recipients without a SENT row still need a rerun
          const sent = await pgdb.public.mailLog.count({
            type: logType,
            email: emails,
            status: ['SENT', 'SCHEDULED'],
          })
          notSent += emails.length - sent
          console.log(
            `Batch ${batch.name}: ${sent} of ${emails.length} have a SENT/SCHEDULED mailLog row`,
          )
        }
      }

      if (!parsed) {
        throw new Error(
          'Provide email addresses as batch files or on stdin, one per line.',
        )
      }
      console.log(
        `Summary: ${parsed} address(es) read, ${skipped} skipped (not in segment), ${total} ${
          argv.dryRun ? 'would be mailed' : 'processed'
        }`,
      )
      if (!argv.dryRun && notSent > 0) {
        console.warn(
          `${notSent} of ${total} address(es) not mailed yet. Re-run the same command.`,
        )
      }

      await pgdb.close()
      console.log('Done!')
    })
    .catch((e) => {
      console.error(e)
      process.exit(1)
    })
}
