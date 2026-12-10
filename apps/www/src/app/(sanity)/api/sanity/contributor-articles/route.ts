import {
  contributorArticlesBodySchema,
  parseJsonBody,
} from '@/app/(sanity)/api/sanity/request-schemas'
import {
  contributorArticlesParams,
  toContributorArticlesPage,
} from '@/app/(sanity)/components/contributor/articles-feed/contributor-articles-page'
import { ARTICLES_BY_AUTHOR_QUERY } from '@/app/(sanity)/groq/articles-by-author-query'
import { sanityClientFetch } from '@/app/(sanity)/lib/fetch'
import { NextResponse } from 'next/server'

export async function POST(req: Request) {
  const parsed = await parseJsonBody(req, contributorArticlesBodySchema)
  if (parsed instanceof Response) {
    return parsed
  }

  const { userId, cursor } = parsed
  const data = await sanityClientFetch(
    ARTICLES_BY_AUTHOR_QUERY,
    contributorArticlesParams(userId, cursor),
    { stega: false, tag: 'contributor-articles-route' },
  )

  return NextResponse.json(toContributorArticlesPage(data ?? null))
}
