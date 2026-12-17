import { LATEST_AUDIO_ARTICLES_QUERY } from '@/app/(sanity)/groq/audio-queue-items-query'
import {
  badRequest,
  latestAudioArticlesQuerySchema,
} from '@/app/(sanity)/api/sanity/request-schemas'
import { sanityClientFetch } from '@/app/(sanity)/lib/fetch'
import { NextRequest, NextResponse } from 'next/server'

/**
 * Plain API route rather than a server action, for the same reason as
 * `../audio-queue-items/route.ts`: the audio player is reachable from both
 * the App Router and the legacy Pages Router, and only App Router pages get
 * the RSC compilation that keeps `defineLive` out of the client bundle.
 */
export async function GET(req: NextRequest) {
  const parsed = latestAudioArticlesQuerySchema.safeParse(
    Object.fromEntries(req.nextUrl.searchParams),
  )
  if (!parsed.success) {
    return badRequest(parsed.error)
  }

  const { limit, lastPublishDate, lastId } = parsed.data
  const data = await sanityClientFetch(
    LATEST_AUDIO_ARTICLES_QUERY,
    {
      limit,
      lastPublishDate: lastPublishDate ?? null,
      lastId: lastId ?? null,
    },
    { stega: false, tag: 'latest-audio-articles-route' },
  )

  return NextResponse.json(data ?? [])
}
