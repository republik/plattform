import {
  ArticleBookmarkDocument,
  SearchResultUserDataDocument,
  UserDocumentProgressDocument,
} from '#graphql/republik-api/__generated__/gql/graphql'

import { reportError } from '@/lib/errors/reportError'

// BookmarkAction and useReadingPosition key their queries by the Collections
// document id, which for Sanity articles is `sanity:<_id>` (see
// collectionsDocumentId). Typesense article ids are the bare Sanity _id.
const toCollectionsId = (articleId) => `sanity:${articleId}`

/**
 * Loads the member's bookmark and reading-progress state for all article
 * results in ONE request and writes it into the cache entries of the
 * single-item queries (ArticleBookmark / UserDocumentProgress) that every
 * result's actions run -- otherwise each result fires both on its own.
 *
 * Both are root fields with arguments, so there is no shared entity to
 * redirect to (unlike discussions); each result is written under its own
 * variables. Missing entries (the batch returns null for "none") are written
 * as null so they aren't asked for again. A field that errored is NOT written:
 * "failed" must not be cached as "none", the result then simply asks itself.
 *
 * Members only: callers must skip this for everyone else, whose actions skip
 * the queries too. Failures are reported but never thrown.
 */
export const prefetchUserData = async (apolloClient, nodes) => {
  const articleIds = [
    ...new Set(
      nodes.filter((node) => node.kind === 'Document').map((node) => node.id),
    ),
  ]
  if (!articleIds.length) {
    return
  }
  const documentIds = articleIds.map(toCollectionsId)

  let result
  try {
    result = await apolloClient.query({
      query: SearchResultUserDataDocument,
      variables: { documentIds },
      // keep the data of the field that worked if the other one errored
      errorPolicy: 'all',
    })
  } catch (error) {
    reportError('search/prefetchUserData', error)
    return
  }

  const { data, errors } = result
  const failed = (field) =>
    !data?.[field] || errors?.some((error) => error.path?.[0] === field)
  if (errors?.length) {
    reportError('search/prefetchUserData', errors[0])
  }

  if (!failed('userCollectionItemsByIds')) {
    documentIds.forEach((documentId, index) => {
      apolloClient.writeQuery({
        query: ArticleBookmarkDocument,
        variables: { documentId },
        data: { userCollectionItem: data.userCollectionItemsByIds[index] ?? null },
      })
    })
  }

  if (!failed('userDocumentProgressByIds')) {
    documentIds.forEach((documentId, index) => {
      apolloClient.writeQuery({
        query: UserDocumentProgressDocument,
        variables: { documentId },
        data: {
          userDocumentProgress: data.userDocumentProgressByIds[index] ?? null,
        },
      })
    })
  }
}
