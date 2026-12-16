import { TEASER_SMALL_FRAGMENT } from '@/app/(sanity)/groq/teaser-small-fragment'
import { defineQuery } from 'next-sanity'

// Teaser for an article path referenced from the DatoCMS-managed
// Challenge Accepted pages, in the same shape as the front's teaser lists.
export const CHALLENGE_ACCEPTED_TEASER_QUERY = defineQuery(
  `*[_type == "article" && slug.current == $slug][0]{
    ${TEASER_SMALL_FRAGMENT}
  }`,
)
