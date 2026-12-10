import {
  type ContributorArticlesCursor,
  contributorArticlesParams,
  toContributorArticlesPage,
} from '@/app/(sanity)/components/contributor/articles-feed/contributor-articles-page'
import { ARTICLES_BY_AUTHOR_QUERY } from '@/app/(sanity)/groq/articles-by-author-query'
import { sanityClientFetch } from '@/app/(sanity)/lib/fetch'
import { NextResponse } from 'next/server'

function isCursor(value: unknown): value is ContributorArticlesCursor {
  const cursor = value as ContributorArticlesCursor
  return (
    typeof cursor === 'object' &&
    cursor !== null &&
    typeof cursor.publishDate === 'string' &&
    typeof cursor.id === 'string'
  )
}

export async function POST(req: Request) {
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return new Response(undefined, {
      status: 400,
      statusText: 'invalid request body',
    })
  }

  const { userId, cursor } = (body ?? {}) as {
    userId?: unknown
    cursor?: unknown
  }
  if (typeof userId !== 'string' || !userId) {
    return new Response(undefined, {
      status: 400,
      statusText: 'userId must be a non-empty string',
    })
  }
  const hasCursor = cursor !== undefined && cursor !== null
  if (hasCursor && !isCursor(cursor)) {
    return new Response(undefined, {
      status: 400,
      statusText: 'cursor must be { publishDate: string, id: string }',
    })
  }

  const data = await sanityClientFetch(
    ARTICLES_BY_AUTHOR_QUERY,
    contributorArticlesParams(userId, isCursor(cursor) ? cursor : undefined),
    { stega: false, tag: 'contributor-articles-route' },
  )

  return NextResponse.json(toContributorArticlesPage(data ?? null))
}
