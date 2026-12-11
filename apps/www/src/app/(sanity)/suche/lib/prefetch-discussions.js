import {
  DiscussionByIdDocument,
  DiscussionsByIdsDocument,
} from '#graphql/republik-api/__generated__/gql/graphql'

import { reportError } from '@/lib/errors/reportError'

/**
 * Loads the discussions of all article results in ONE request and writes them
 * into the Apollo cache. Each result's DiscussionAction then resolves its
 * DiscussionById query from the cache (see the Query.discussion read policy in
 * app/lib/apollo/provider.tsx) instead of firing one request per result.
 *
 * Ids the API returns no discussion for are cached as null, so the result
 * doesn't ask for them again on its own.
 *
 * Must be awaited before the results render: child effects run before parent
 * effects, so a prefetch started after render would lose the race against the
 * per-result queries. Failures are reported but never thrown -- without the
 * prefetch the results simply fall back to one query each.
 */
export const prefetchDiscussions = async (apolloClient, nodes) => {
  const ids = [
    ...new Set(
      nodes
        .filter((node) => node.kind === 'Document')
        .map((node) => node.discussionId)
        .filter(Boolean),
    ),
  ]
  if (!ids.length) {
    return
  }

  try {
    const { data } = await apolloClient.query({
      query: DiscussionsByIdsDocument,
      variables: { ids },
    })
    const found = new Set(
      (data?.discussionsByIds ?? []).filter(Boolean).map((d) => d.id),
    )
    ids
      .filter((id) => !found.has(id))
      .forEach((id) => {
        apolloClient.writeQuery({
          query: DiscussionByIdDocument,
          variables: { id },
          data: { discussion: null },
        })
      })
  } catch (error) {
    reportError('search/prefetchDiscussions', error)
  }
}
