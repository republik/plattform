import { AUDIO_QUEUE_ITEMS_QUERY } from '@/app/(sanity)/groq/audio-queue-items-query'
import {
  badRequest,
  idsBodySchema,
} from '@/app/(sanity)/api/sanity/request-schemas'
import { sanityClientFetch } from '@/app/(sanity)/lib/fetch'
import { NextRequest, NextResponse } from 'next/server'

/**
 * Plain API route rather than a server action: `useAudioQueue` is a shared
 * hook reachable from both the App Router and the legacy Pages Router, and
 * only App Router pages get the RSC compilation that strips a server
 * action's real (server-only) implementation out of the client bundle. A
 * Pages Router page importing a `sanityClientFetch`-based server action bundles
 * `defineLive` itself into clienthrows at runtime. A `fetch()`
 * call to a no such coupling.
 */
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
    AUDIO_QUEUE_ITEMS_QUERY,
    { ids },
    { stega: false, tag: 'audio-queue-items-route' },
  )
  return NextResponse.json(data)
}
