#!/usr/bin/env node
/**
 * Price change 2027: opt-out e-mails from Zendesk (run locally, no database).
 *
 * Tickets tagged preis / preiswunsch → requester e-mails, one per line, unique,
 * lowercase on stdout. Progress and tickets without e-mail on stderr (exit 3).
 * Then on Heroku: priceChange2027OptOutUserIds.js (e-mail → user id).
 *
 * Env: ZENDESK_SUBDOMAIN and ZENDESK_OAUTH_TOKEN (or ZENDESK_EMAIL + ZENDESK_API_TOKEN)
 *
 *   node script/prolong/priceChange2027ZendeskOptOuts.js [--tag x ...] [--status s ...] > emails.txt
 */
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
const log = (...a) => console.error(...a)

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
      log(`  Zendesk ${response.status}, waiting ${wait}s ...`)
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
    log(`  tag "${tag}": ${n} ticket(s)`)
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

async function main() {
  const required = ZENDESK_OAUTH_TOKEN
    ? ['ZENDESK_SUBDOMAIN']
    : ['ZENDESK_SUBDOMAIN', 'ZENDESK_EMAIL', 'ZENDESK_API_TOKEN']
  const missingEnv = required.filter((name) => !process.env[name])
  if (missingEnv.length) {
    log(`missing environment variable(s): ${missingEnv.join(', ')}`)
    return 2
  }

  log(`Zendesk ${ZENDESK_SUBDOMAIN}, tags ${tags.join(', ')} ...`)
  const tickets = await searchTickets()
  const requesters = await fetchUsers([
    ...new Set(tickets.map((t) => t.requester_id).filter(Boolean)),
  ])
  const emails = new Set()
  const withoutEmail = []
  for (const t of tickets) {
    const email = requesters.get(t.requester_id)?.email?.trim().toLowerCase()
    if (email) emails.add(email)
    else withoutEmail.push(t.id)
  }
  process.stdout.write(
    [...emails]
      .sort()
      .map((e) => e + '\n')
      .join(''),
  )
  log(`${tickets.length} ticket(s), ${emails.size} e-mail(s)`)
  if (withoutEmail.length)
    log(`tickets without requester e-mail: ${withoutEmail.join(', ')}`)
  return withoutEmail.length ? 3 : 0
}

main()
  .then((code) => process.exit(code))
  .catch((e) => {
    log(e.message)
    process.exit(1)
  })
