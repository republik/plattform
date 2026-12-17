#!/usr/bin/env node
/**
 * Price change 2027: opt-out e-mails → user ids (read-only SELECT).
 *
 * stdin: e-mails, one per line (priceChange2027ZendeskOptOuts.js).
 * stdout: user ids, one per line → --opt-out of priceChange2027AutoPayPledges.js.
 * stderr: "missing <e-mail>" for e-mails without a user (exit 3), summary.
 *
 *   heroku run --app api-republik-ch --no-tty -x -- node packages/backend-modules/republik/script/prolong/priceChange2027OptOutUserIds.js < emails.txt > optout-user-ids.txt
 */
require('@orbiting/backend-modules-env').config()
const PgDb = require('@orbiting/backend-modules-base/lib/PgDb')
const fs = require('fs')

async function main() {
  const emails = [
    ...new Set(
      fs
        .readFileSync(0, 'utf8')
        .split(/\r?\n/)
        .map((l) => l.trim().toLowerCase())
        .filter(Boolean),
    ),
  ]
  if (!emails.length) {
    console.error('no e-mails on stdin')
    return 2
  }
  const pgdb = await PgDb.connect()
  let users
  try {
    users = await pgdb.query(
      `SELECT id, lower(email) AS email FROM public.users
        WHERE lower(email) = ANY(:emails::text[])`,
      { emails },
    )
  } finally {
    await pgdb.close()
  }
  const byEmail = new Map(users.map((u) => [u.email, u.id]))
  const missing = emails.filter((e) => !byEmail.has(e))
  process.stdout.write(
    [...new Set(byEmail.values())].map((id) => id + '\n').join(''),
  )
  missing.forEach((e) => console.error(`missing ${e}`))
  console.error(
    `${emails.length} e-mail(s): ${byEmail.size} user(s), ${missing.length} missing`,
  )
  return missing.length ? 3 : 0
}

main()
  .then((code) => process.exit(code))
  .catch((e) => {
    console.error(e.message)
    process.exit(1)
  })
