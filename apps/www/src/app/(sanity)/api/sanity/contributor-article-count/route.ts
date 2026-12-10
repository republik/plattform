import { ARTICLES_BY_AUTHOR_COUNT_QUERY } from '@/app/(sanity)/groq/articles-by-author-query'
import { sanityClientFetch } from '@/app/(sanity)/lib/fetch'
import { NextResponse } from 'next/server'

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

  const userId = (body as { userId?: unknown })?.userId
  if (typeof userId !== 'string' || !userId) {
    return new Response(undefined, {
      status: 400,
      statusText: 'userId must be a non-empty string',
    })
  }

  const count = await sanityClientFetch(
    ARTICLES_BY_AUTHOR_COUNT_QUERY,
    { userId },
    { stega: false, tag: 'contributor-article-count-route' },
  )

  return NextResponse.json(count ?? 0)
}
