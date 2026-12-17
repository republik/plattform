import {
  badRequest,
  contributorArticleCountBodySchema,
} from '@/app/(sanity)/api/sanity/request-schemas'
import { ARTICLES_BY_AUTHOR_COUNT_QUERY } from '@/app/(sanity)/groq/articles-by-author-query'
import { sanityClientFetch } from '@/app/(sanity)/lib/fetch'
import { NextRequest, NextResponse } from 'next/server'

export async function POST(req: NextRequest) {
  let json: unknown
  try {
    json = await req.json()
  } catch {
    return NextResponse.json({ error: 'invalid request body' }, { status: 400 })
  }

  const parsed = contributorArticleCountBodySchema.safeParse(json)
  if (!parsed.success) {
    return badRequest(parsed.error)
  }

  const count = await sanityClientFetch(
    ARTICLES_BY_AUTHOR_COUNT_QUERY,
    { userId: parsed.data.userId },
    { stega: false, tag: 'contributor-article-count-route' },
  )

  return NextResponse.json(count ?? 0)
}
