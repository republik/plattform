import {
  badRequest,
  contributorArticlesBodySchema,
} from '@/app/(sanity)/api/sanity/request-schemas'
import {
  contributorArticlesParams,
  toContributorArticlesPage,
} from '@/app/(sanity)/components/contributor/articles-feed/contributor-articles-page'
import { ARTICLES_BY_AUTHOR_QUERY } from '@/app/(sanity)/groq/articles-by-author-query'
import { sanityClientFetch } from '@/app/(sanity)/lib/fetch'
import { NextRequest, NextResponse } from 'next/server'

export async function POST(req: NextRequest) {
  let json: unknown
  try {
    json = await req.json()
  } catch {
    return NextResponse.json({ error: 'invalid request body' }, { status: 400 })
  }

  const parsed = contributorArticlesBodySchema.safeParse(json)
  if (!parsed.success) {
    return badRequest(parsed.error)
  }

  const { userId, cursor } = parsed.data
  const data = await sanityClientFetch(
    ARTICLES_BY_AUTHOR_QUERY,
    contributorArticlesParams(userId, cursor),
    { stega: false, tag: 'contributor-articles-route' },
  )

  return NextResponse.json(toContributorArticlesPage(data ?? null))
}
