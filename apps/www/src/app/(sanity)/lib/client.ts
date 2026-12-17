import 'server-only'

import { dataset, projectId, studioUrl } from '@/app/(sanity)/lib/env'
import type { ContentSourceMapParsedPath } from '@sanity/client/stega'
import { createClient } from 'next-sanity'

// Never stega-encode these source fields
const STEGA_SKIP_FIELDS: ContentSourceMapParsedPath = [
  'size',
  'figureSize',
  'layout',
  'imagePosition',
  'identifier',
  'textSize',
  'textPosition',
  'textAlignment',
  'syntheticVoice',
  'syntheticVoice2',
  'readingAccess',
  'discussionAnonymity',
  'sourceType',
  'appearance',
  'code',
  'name',
]

// The dataset is private: without a token, queries don't fail but silently
// return null / [], so a missing token must fail loudly instead.
const token = process.env.SANITY_API_READ_TOKEN
if (!token) throw new Error('Missing SANITY_API_READ_TOKEN')

/**
 * The base Sanity client.
 *
 * DO NOT use this to fetch content directly, only to build other, more specific clients.
 */
export const client = createClient({
  projectId,
  dataset,
  apiVersion: '2026-09-17',
  useCdn: true,
  token,
  // The token can read drafts: never return them unless a derived client
  // explicitly opts in (see lib/live.ts for preview)
  perspective: 'published',
  stega: {
    studioUrl,
    filter: (props) => {
      const fieldName = props.sourcePath.at(-1)

      if (STEGA_SKIP_FIELDS.includes(fieldName)) {
        return false
      }

      return props.filterDefault(props)
    },
  },
})
