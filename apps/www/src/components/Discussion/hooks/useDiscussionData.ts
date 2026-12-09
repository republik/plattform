import { useEffect, useRef } from 'react'
import { ApolloError, ApolloQueryResult, useQuery } from '@apollo/client'
import { DISCUSSION_NEW_COMMENTS_QUERY } from '../graphql/documents'
import produce from '@/lib/immer'
import { bumpCounts, mergeComment, mergeComments } from '../graphql/store'
import {
  DiscussionQuery,
  DiscussionQueryVariables,
  useDiscussionQuery,
} from '../graphql/queries/DiscussionQuery.graphql'

// TODO: Add proper type
type NewCommentsData = {
  comments: { nodes: any[] }
}

type NewCommentsVariables = {
  discussionId: string
  first: number
}

const COMMENTS_POLL_INTERVAL_MS = 45_000
// Comments fetched per poll. If more than this are written between two polls,
// only the newest ones are picked up; the rest show up on the next reload.
const POLL_COMMENTS_COUNT = 20

/**
 * Merge a comment written by someone else into the loaded discussion.
 *
 * The Comment object in the cache is updated regardless. We only take care
 * of the Discussion object: show the comment right away if it is the first
 * one, otherwise just bump the counts and let the user click "Load More".
 * Comments the current user wrote are already merged by the submit mutation;
 * bumpCounts / mergeComment dedupe those by ID.
 */
function applyNewComment(
  previousResult: DiscussionQuery,
  comment: any,
  {
    initialParentId,
    activeTag,
  }: { initialParentId?: string; activeTag?: string },
): DiscussionQuery {
  if (!previousResult?.discussion) {
    return previousResult
  }
  if (initialParentId && !comment.parentIds.includes(initialParentId)) {
    return previousResult
  }
  if (
    previousResult.discussion.comments.nodes.some((n) => n.id === comment.id)
  ) {
    return previousResult
  }
  if (previousResult.discussion.comments.totalCount === 0) {
    return produce(
      previousResult,
      mergeComment({ comment, initialParentId, activeTag }),
    )
  }
  return produce(previousResult, bumpCounts({ comment, initialParentId }))
}

type DiscussionOptions = {
  orderBy: string
  activeTag?: string
  depth?: number
  focusId?: string
  parentId?: string
  includeParent?: boolean
}

type FetchMoreParams = DiscussionQueryVariables & {
  appendAfter?: string
}

export type FetchDiscussionFunctionType = (
  params?: Partial<FetchMoreParams>,
) => Promise<ApolloQueryResult<DiscussionQuery>>

// Data returned by the hook
type DiscussionData = {
  discussion: DiscussionQuery['discussion'] | undefined
  loading: boolean
  error: ApolloError
  refetch: FetchDiscussionFunctionType
  fetchMore: FetchDiscussionFunctionType
}

function useDiscussionData(
  discussionPath: string,
  options?: DiscussionOptions,
): DiscussionData {
  const {
    data: { discussion } = {},
    error,
    loading,
    fetchMore,
    updateQuery,
    refetch,
    previousData,
  } = useDiscussionQuery({
    variables: {
      discussionPath,
      orderBy: options.orderBy,
      depth: options.depth,
      focusId: options.focusId,
      activeTag: options.activeTag,
      parentId: options.parentId,
      includeParent: options.includeParent,
    },
  })

  /**
   * Merge previous and next comments when fetching more
   * @param parentId
   * @param after
   * @param appendAfter
   * @param depth
   * @param includeParent
   */
  const enhancedFetchMore = ({
    parentId,
    after,
    appendAfter,
    depth,
    includeParent,
  }: FetchMoreParams) =>
    fetchMore({
      variables: {
        discussionPath,
        parentId,
        after,
        orderBy: options.orderBy,
        activeTag: options.activeTag,
        depth: depth || 3,
        includeParent,
      },
      // Explanation: updateQuery is deprecated and not typed in TS
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment
      // @ts-ignore
      updateQuery: (previousResult, { fetchMoreResult: { discussion } }) => {
        return produce(
          previousResult,
          mergeComments({
            parentId,
            appendAfter,
            comments: discussion.comments,
          }),
        )
      },
    })

  const initialParentId = options.parentId
  const loadedDiscussionId = discussion?.id

  /*
   * Pick up comments of other users by polling the newest comments. This is
   * a separate query (instead of polling DISCUSSION_QUERY) so that comments
   * loaded via fetchMore are not overwritten.
   */
  const { data: newCommentsData } = useQuery<
    NewCommentsData,
    NewCommentsVariables
  >(DISCUSSION_NEW_COMMENTS_QUERY, {
    variables: { discussionId: loadedDiscussionId, first: POLL_COMMENTS_COUNT },
    skip: !loadedDiscussionId,
    fetchPolicy: 'network-only',
    pollInterval: COMMENTS_POLL_INTERVAL_MS,
    skipPollAttempt: () => document.hidden,
  })

  // IDs of comments already known. null until the first poll response arrived.
  const seenCommentIds = useRef<{
    discussionId: string
    ids: Set<string>
  } | null>(null)

  useEffect(() => {
    const nodes = newCommentsData?.comments?.nodes
    if (!loadedDiscussionId || !nodes) {
      return
    }
    if (seenCommentIds.current?.discussionId !== loadedDiscussionId) {
      // First response: everything in it is already part of the loaded
      // discussion (and its counts), so only remember the IDs.
      seenCommentIds.current = {
        discussionId: loadedDiscussionId,
        ids: new Set(nodes.map((node) => node.id)),
      }
      return
    }
    const { ids } = seenCommentIds.current
    // nodes are newest first, apply oldest first
    const newComments = nodes.filter((node) => !ids.has(node.id)).reverse()
    for (const comment of newComments) {
      ids.add(comment.id)
      updateQuery((previousResult) =>
        applyNewComment(previousResult, comment, {
          initialParentId,
          activeTag: options.activeTag,
        }),
      )
    }
  }, [newCommentsData, loadedDiscussionId])

  return {
    discussion: discussion || previousData?.discussion,
    loading: loading,
    error,
    refetch,
    fetchMore: enhancedFetchMore,
  }
}

export default useDiscussionData
