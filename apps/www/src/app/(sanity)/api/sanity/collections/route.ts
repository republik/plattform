import { COLLECTIONS_QUERY } from '@/app/(sanity)/groq/collections-query'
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
    COLLECTIONS_QUERY,
    { ids },
    { tag: 'collections-route', stega: false },
  )
  return NextResponse.json(data)
}
