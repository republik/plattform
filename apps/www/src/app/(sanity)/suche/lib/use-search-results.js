import { useCallback, useEffect, useRef, useState } from 'react'
import { useApolloClient } from '@apollo/client'

import { useMe } from '@/lib/context/MeContext'

import { reportError } from '@/lib/errors/reportError'
import { runWithTypesenseClient } from './typesense-key'
import { runSearch } from './typesense-adapter'
import { prefetchDiscussions } from './prefetch-discussions'
import { prefetchUserData } from './prefetch-user-data'

const fetchPage = async (
  apolloClient,
  { searchQuery, filter, sort, canTrack },
  page,
) => {
  const search = await runWithTypesenseClient(
    apolloClient,
    (client, { collections }) =>
      runSearch(client, { searchQuery, filter, sort, page, collections }),
  )
  // One batched request per kind of per-result data instead of one request
  // per result. Bookmarks and reading progress exist for members only -- the
  // result actions skip those queries for everyone else.
  await Promise.all([
    prefetchDiscussions(apolloClient, search.nodes),
    canTrack ? prefetchUserData(apolloClient, search.nodes) : undefined,
  ])
  return search
}

// Fetches page 1 whenever (searchQuery, filter, sort) changes, and exposes
// fetchMore for subsequent pages. No cross-component cache or dedup --
// callers needing a shared result should fetch once and pass it down.
export const useSearchResults = ({ searchQuery, filter, sort, skip: skipProp }) => {
  const apolloClient = useApolloClient()
  const { meLoading, isMember, hasActiveMembership } = useMe()
  const canTrack = isMember && hasActiveMembership
  // Wait for the membership: it decides whether per-result user data is
  // prefetched, and prefetching after the results rendered is too late.
  const skip = skipProp || meLoading
  const [state, setState] = useState({
    search: undefined,
    loading: !skip,
    error: null,
  })
  const pageRef = useRef(0)
  const loadingMoreRef = useRef(false)

  useEffect(() => {
    if (skip) {
      pageRef.current = 0
      setState({ search: undefined, loading: false, error: null })
      return
    }

    let cancelled = false
    pageRef.current = 0
    setState({ search: undefined, loading: true, error: null })

    fetchPage(apolloClient, { searchQuery, filter, sort, canTrack }, 1).then(
      (search) => {
        if (cancelled) return
        pageRef.current = 1
        setState({ search, loading: false, error: null })
      },
      (error) => {
        if (cancelled) return
        setState({ search: undefined, loading: false, error })
      },
    )

    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    apolloClient,
    searchQuery,
    filter?.key,
    filter?.value,
    sort?.key,
    sort?.direction,
    skip,
    canTrack,
  ])

  const fetchMore = useCallback(async () => {
    if (loadingMoreRef.current || !state.search?.pageInfo?.hasNextPage) {
      return
    }
    loadingMoreRef.current = true
    const page = pageRef.current + 1
    try {
      const next = await fetchPage(
        apolloClient,
        { searchQuery, filter, sort, canTrack },
        page,
      )
      pageRef.current = page
      setState((current) => ({
        ...current,
        search: {
          ...current.search,
          ...next,
          nodes: [...current.search.nodes, ...next.nodes],
        },
      }))
    } catch (error) {
      reportError('search/loadMore', error)
    } finally {
      loadingMoreRef.current = false
    }
  }, [apolloClient, searchQuery, filter, sort, canTrack, state.search])

  return { ...state, fetchMore }
}
