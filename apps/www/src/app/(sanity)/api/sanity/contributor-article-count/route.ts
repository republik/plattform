import {
  contributorArticleCountBodySchema,
  parseJsonBody,
} from '@/app/(sanity)/api/sanity/request-schemas'
import { ARTICLES_BY_AUTHOR_COUNT_QUERY } from '@/app/(sanity)/groq/articles-by-author-query'
import { sanityClientFetch } from '@/app/(sanity)/lib/fetch'
import { NextResponse } from 'next/server'

export async function POST(req: Request) {
  const parsed = await parseJsonBody(req, contributorArticleCountBodySchema)
  if (parsed instanceof Response) {
    return parsed
  }

  const count = await sanityClientFetch(
    ARTICLES_BY_AUTHOR_COUNT_QUERY,
    { userId: parsed.userId },
    { stega: false, tag: 'contributor-article-count-route' },
  )

  return NextResponse.json(count ?? 0)
}
