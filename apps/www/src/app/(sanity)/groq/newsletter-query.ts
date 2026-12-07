import { NEWSLETTER_FRAGMENT } from '@/app/(sanity)/groq/newsletter-fragment'
import { defineQuery } from 'next-sanity'

export const NEWSLETTER_QUERY = defineQuery(
  `*[_type == "newsletter" && _id == $id][0]{
    ${NEWSLETTER_FRAGMENT}
  }`,
)
