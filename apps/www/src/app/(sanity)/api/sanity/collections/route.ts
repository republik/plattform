import { COLLECTIONS_QUERY } from '@/app/(sanity)/groq/collections-query'
import {
  badRequest,
  idsBodySchema,
} from '@/app/(sanity)/api/sanity/request-schemas'
import { sanityClientFetch } from '@/app/(sanity)/lib/fetch'
import { NextRequest, NextResponse } from 'next/server'

export async function POST(req: NextRequest) {
  let json: unknown
  try {
    json = await req.json()
  } catch {
    return NextResponse.json({ error: 'invalid request body' }, { status: 400 })
  }

  const parsed = idsBodySchema.safeParse(json)
  if (!parsed.success) {
    return badRequest(parsed.error)
  }

  const { ids } = parsed.data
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
