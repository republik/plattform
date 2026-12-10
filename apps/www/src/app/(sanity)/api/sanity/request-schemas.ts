/**
 * Request validation for the public `/api/sanity/*` routes.
 *
 * These routes query the private dataset with a server-side token on behalf
 * of anonymous callers, so inputs are kept as tight as possible: every
 * distinct body is a separate cache entry and thus a separate authenticated
 * Sanity request.
 */
import type { ContributorArticlesCursor } from '@/app/(sanity)/components/contributor/articles-feed/contributor-articles-page'
import { NextResponse } from 'next/server'
import * as z from 'zod'

/**
 * Published Sanity document IDs: letters, digits, `_` and `-`, at most 128
 * chars. Dots are rejected: they mark non-published documents such as
 * `drafts.…` or `versions.<release>.…`, which these routes never serve.
 */
const sanityId = z.string().regex(/^[\w-]{1,128}$/)

/** Republik user IDs (as stored in `contributor.userId`). */
const userId = z.string().uuid()

/** ISO date or datetime, as used for `publishDate`. */
const publishDate = z
  .string()
  .max(40)
  .refine((value) => !Number.isNaN(Date.parse(value)), 'invalid date')

/**
 * Upper bound for ID lists. Generous because the notification feed
 * accumulates IDs while scrolling, but it bounds query size.
 */
const MAX_IDS = 500

export const idsBodySchema = z.object({
  ids: z.array(sanityId).max(MAX_IDS),
})

export const contributorArticleCountBodySchema = z.object({
  userId,
})

export const contributorArticlesBodySchema = z.object({
  userId,
  cursor: z
    .object({ publishDate, id: sanityId })
    .nullish()
    // zod marks every key optional without `strictNullChecks`; restore the
    // real type here, the object schema above guarantees both keys.
    .transform((cursor) => (cursor as ContributorArticlesCursor) ?? undefined),
})

export const latestAudioArticlesQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(50).default(20),
    lastPublishDate: publishDate.optional(),
    lastId: sanityId.optional(),
  })
  .refine(
    ({ lastPublishDate, lastId }) => !lastPublishDate === !lastId,
    'lastPublishDate and lastId must be given together',
  )

/**
 * Generic 400 for public callers. Validation details are only included in
 * development: no caller reads them, and they would just help probing.
 */
function badRequest(error: z.ZodError): Response {
  return NextResponse.json(
    process.env.NODE_ENV === 'production'
      ? { error: 'invalid request' }
      : { error: 'invalid request', issues: error.flatten() },
    { status: 400 },
  )
}

/**
 * Parses and validates a JSON request body. Returns the parsed data, or a
 * 400 `Response` to return as-is.
 */
export async function parseJsonBody<T extends z.ZodTypeAny>(
  req: Request,
  schema: T,
): Promise<z.output<T> | Response> {
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'invalid request body' }, { status: 400 })
  }

  const result = schema.safeParse(body)
  return result.success ? result.data : badRequest(result.error)
}

/** Like `parseJsonBody`, for a request's query string. */
export function parseSearchParams<T extends z.ZodTypeAny>(
  req: Request,
  schema: T,
): z.output<T> | Response {
  const params = Object.fromEntries(new URL(req.url).searchParams)
  const result = schema.safeParse(params)
  return result.success ? result.data : badRequest(result.error)
}
