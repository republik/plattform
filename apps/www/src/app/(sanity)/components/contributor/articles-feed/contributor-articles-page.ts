import { ARTICLES_BY_AUTHOR_PAGE_SIZE } from '@/app/(sanity)/groq/articles-by-author-query'
import type { ARTICLES_BY_AUTHOR_QUERY_RESULT } from '@/sanity.types'
import { stegaClean } from 'next-sanity'

/** Where the next page resumes: the sort key of the last item shown. */
export type ContributorArticlesCursor = {
  publishDate: string
  id: string
}

export type ContributorArticlesPage = {
  teasers: NonNullable<ARTICLES_BY_AUTHOR_QUERY_RESULT>
  hasMore: boolean
  cursor?: ContributorArticlesCursor
}

/** Query params for a page, with the nulls the first page needs. */
export function contributorArticlesParams(
  userId: string,
  cursor?: ContributorArticlesCursor,
) {
  return {
    userId,
    lastPublishDate: cursor?.publishDate ?? null,
    lastId: cursor?.id ?? null,
    // One over the page size: the extra document is the next-page probe.
    limit: ARTICLES_BY_AUTHOR_PAGE_SIZE + 1,
  }
}

/**
 * Turns a raw query result into a page: drops the probe document, reports
 * whether it was there, and hands back the cursor to resume from.
 *
 * Used by the `/api/sanity/contributor-articles` route; the browser only
 * consumes the resulting page via `fetchSanityContributorArticlesPage`.
 */
export function toContributorArticlesPage(
  data: ARTICLES_BY_AUTHOR_QUERY_RESULT,
): ContributorArticlesPage {
  // Null when no contributor carries the requested userId.
  const rows = data ?? []
  const teasers = rows.slice(0, ARTICLES_BY_AUTHOR_PAGE_SIZE)
  const last = teasers.at(-1)

  return {
    teasers,
    hasMore: rows.length > ARTICLES_BY_AUTHOR_PAGE_SIZE,
    // Both halves are required, so an article without a publishDate ends the
    // feed rather than restarting it from the top. The query filters those out
    // anyway; this only satisfies the nullable generated type.
    // In preview the value carries stega characters, which no GROQ
    // comparison would match.
    cursor: last?.publishDate
      ? { publishDate: stegaClean(last.publishDate), id: last._id }
      : undefined,
  }
}
