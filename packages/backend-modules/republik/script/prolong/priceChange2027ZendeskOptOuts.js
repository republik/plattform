#!/usr/bin/env node
/**
 * Price change 2027: opt-out list from Zendesk.
 *
 * Downloads tickets tagged preis / preiswunsch (Zendesk tags
 * have no spaces), maps the requester e-mails to user ids (read-only SELECT)
 * and writes into --out (default ~/price-change-2027-migration):
 *   optout-user-ids-<ts>.txt  one user id per line → --opt-out for the
 *                             AutoPay and Stripe scripts
 *   optouts-<ts>.csv          userId, email, legacyAbo, tickets (review)
 *   missing-<ts>.csv          e-mails without a user + tickets without e-mail
 *
 * The requester e-mail may differ from the account e-mail: check missing.
 * Files contain personal data (mode 600), delete when done.
 *
 * Env: DATABASE_URL, ZENDESK_SUBDOMAIN and ZENDESK_OAUTH_TOKEN
 *      (or ZENDESK_EMAIL + ZENDESK_API_TOKEN)
 *
 *   node script/prolong/priceChange2027ZendeskOptOuts.js [--tag x ...] [--status s ...] [--out dir]
 */
require('@orbiting/backend-modules-env').config()
const PgDb = require('@orbiting/backend-modules-base/lib/PgDb')
const fs = require('fs')
const os = require('os')
const path = require('path')

const {
  ZENDESK_SUBDOMAIN,
  ZENDESK_EMAIL,
  ZENDESK_API_TOKEN,
  ZENDESK_OAUTH_TOKEN,
} = process.env

const args = process.argv.slice(2)
const option = (name) =>
  args.flatMap((a, i) =>
    a === `--${name}` && args[i + 1] && !args[i + 1].startsWith('--')
      ? [args[i + 1]]
      : [],
  )
const tags = option('tag').length ? option('tag') : ['preis', 'preiswunsch']
const statuses = option('status')
const outDir =
  option('out')[0] || path.join(os.homedir(), 'price-change-2027-migration')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const baseUrl = () => `https://${ZENDESK_SUBDOMAIN}.zendesk.com`
const authHeader = () =>
  ZENDESK_OAUTH_TOKEN
    ? `Bearer ${ZENDESK_OAUTH_TOKEN}`
    : 'Basic ' +
      Buffer.from(`${ZENDESK_EMAIL}/token:${ZENDESK_API_TOKEN}`).toString(
        'base64',
      )

// GET with retry on 429 / 5xx
const get = async (url) => {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(url, {
      headers: { Authorization: authHeader(), Accept: 'application/json' },
    })
    if (response.ok) return response.json()
    if ((response.status === 429 || response.status >= 500) && attempt <= 5) {
      const wait =
        response.status === 429
          ? Number(response.headers.get('retry-after') || 10)
          : attempt * 2
      console.log(`  Zendesk ${response.status}, waiting ${wait}s ...`)
      await sleep(wait * 1000)
      continue
    }
    if (response.status === 401 || response.status === 403)
      throw new Error(
        `Zendesk refused the credentials (HTTP ${response.status})`,
      )
    throw new Error(`Zendesk request failed: HTTP ${response.status} ${url}`)
  }
}

// one search per tag (cursor export, > 1000 results ok), merged by ticket id
const searchTickets = async () => {
  const tickets = new Map()
  for (const tag of tags) {
    const query = [`tags:"${tag}"`, ...statuses.map((s) => `status:${s}`)].join(
      ' ',
    )
    let url =
      `${baseUrl()}/api/v2/search/export.json` +
      `?filter[type]=ticket&page[size]=100&query=${encodeURIComponent(query)}`
    let n = 0
    while (url) {
      const page = await get(url)
      for (const t of page.results || []) {
        tickets.set(t.id, t)
        n++
      }
      url = page.meta && page.meta.has_more ? page.links.next : null
    }
    console.log(`  tag "${tag}": ${n} ticket(s)`)
  }
  return [...tickets.values()]
}

const fetchUsers = async (ids) => {
  const users = new Map()
  for (let i = 0; i < ids.length; i += 100) {
    const { users: found = [] } = await get(
      `${baseUrl()}/api/v2/users/show_many.json?ids=${ids
        .slice(i, i + 100)
        .join(',')}`,
    )
    found.forEach((u) => users.set(u.id, u))
  }
  return users
}

// CSV cell; no formula injection
const cell = (v) => {
  let s = String(v ?? '')
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
const csv = (header, rows) =>
  [header, ...rows].map((r) => r.map(cell).join(',')).join('\n') + '\n'

async function main() {
  const required = ZENDESK_OAUTH_TOKEN
    ? ['ZENDESK_SUBDOMAIN', 'DATABASE_URL']
    : [
        'ZENDESK_SUBDOMAIN',
        'ZENDESK_EMAIL',
        'ZENDESK_API_TOKEN',
        'DATABASE_URL',
      ]
  const missingEnv = required.filter((name) => !process.env[name])
  if (missingEnv.length) {
    console.error(`missing environment variable(s): ${missingEnv.join(', ')}`)
    return 2
  }

  console.log(`Zendesk ${ZENDESK_SUBDOMAIN}, tags ${tags.join(', ')} ...`)
  const tickets = await searchTickets()
  const requesters = await fetchUsers([
    ...new Set(tickets.map((t) => t.requester_id).filter(Boolean)),
  ])

  // e-mail → ticket ids / tags
  const byEmail = new Map()
  const withoutEmail = []
  for (const t of tickets) {
    const email = requesters.get(t.requester_id)?.email?.trim().toLowerCase()
    if (!email) {
      withoutEmail.push(t)
      continue
    }
    const e = byEmail.get(email) || { tickets: [], tags: new Set() }
    e.tickets.push(t.id)
    t.tags.filter((tag) => tags.includes(tag)).forEach((tag) => e.tags.add(tag))
    byEmail.set(email, e)
  }

  const pgdb = await PgDb.connect()
  let users
  try {
    users = await pgdb.query(
      `SELECT u.id, lower(u.email) AS email,
              EXISTS (SELECT 1 FROM public.memberships m
                        JOIN public."membershipTypes" mt ON mt.id = m."membershipTypeId"
                       WHERE m."userId" = u.id AND m.active
                         AND mt.name IN ('ABO', 'ABO_GIVE_MONTHS')) AS "legacyAbo"
         FROM public.users u
        WHERE lower(u.email) = ANY(:emails::text[])`,
      { emails: [...byEmail.keys()] },
    )
  } finally {
    await pgdb.close()
  }
  const userByEmail = new Map(users.map((u) => [u.email, u]))

  const found = []
  const missing = []
  for (const [email, e] of [...byEmail.entries()].sort()) {
    const u = userByEmail.get(email)
    const ticketIds = e.tickets.join(' ')
    if (u) found.push([u.id, email, u.legacyAbo ? 'yes' : 'no', ticketIds])
    else
      missing.push([
        email,
        'no user with this e-mail',
        ticketIds,
        [...e.tags].join(' '),
      ])
  }
  for (const t of withoutEmail)
    missing.push([
      '',
      'ticket without requester e-mail',
      t.id,
      t.tags.join(' '),
    ])

  process.umask(0o077)
  fs.mkdirSync(outDir, { recursive: true, mode: 0o700 })
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const idsFile = path.join(outDir, `optout-user-ids-${ts}.txt`)
  const csvFile = path.join(outDir, `optouts-${ts}.csv`)
  const missingFile = path.join(outDir, `missing-${ts}.csv`)
  fs.writeFileSync(
    idsFile,
    [...new Set(found.map((r) => r[0]))].join('\n') + '\n',
  )
  fs.writeFileSync(
    csvFile,
    csv(['userId', 'email', 'legacyAbo', 'tickets'], found),
  )
  fs.writeFileSync(
    missingFile,
    csv(['email', 'problem', 'tickets', 'tags'], missing),
  )

  console.log(
    `\n${tickets.length} ticket(s), ${byEmail.size} e-mail(s): ${
      found.length
    } user(s) (legacy ABO: ${found.filter((r) => r[2] === 'yes').length}), ${
      missing.length
    } missing`,
  )
  console.log(
    `user ids: ${idsFile}\nreview:   ${csvFile}\nmissing:  ${missingFile}`,
  )
  console.log('Contains personal data, delete when done.')
  return missing.length ? 3 : 0
}

main()
  .then((code) => process.exit(code))
  .catch((e) => {
    console.error(e.message)
    process.exit(1)
  })
