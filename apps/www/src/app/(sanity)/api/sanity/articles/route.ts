import { ARTICLES_BY_IDS_QUERY } from '@/app/(sanity)/groq/articles-by-ids-query'
import {
  idsBodySchema,
  parseJsonBody,
} from '@/app/(sanity)/api/sanity/request-schemas'
import { sanityClientFetch } from '@/app/(sanity)/lib/fetch'
import { NextResponse } from 'next/server'

export async function POST(req: Request) {
  const parsed = await parseJsonBody(req, idsBodySchema)
  if (parsed instanceof Response) {
    return parsed
  }

  const { ids } = parsed
  if (ids.length === 0) {
    return NextResponse.json([])
  }

  const data = await sanityClientFetch(
    ARTICLES_BY_IDS_QUERY,
    { ids },
    { stega: false, tag: 'articles-route' },
  )
  return NextResponse.json(data)
}
