/**
 * Client-side helpers and React hooks to fetch Sanity data exposed by our API
 * routes. The browser never talks to Sanity directly.
 */

import type {
  ContributorArticlesCursor,
  ContributorArticlesPage,
} from '@/app/(sanity)/components/contributor/articles-feed/contributor-articles-page'
import { useEffect, useState } from 'react'

async function postSanityRoute<T>(route: string, body: unknown): Promise<T> {
  const response = await fetch(route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    throw new Error(`Failed to fetch Sanity data: ${response.status}`)
  }
  return response.json()
}

function createHook<T extends { _id: string }>(route: string) {
  return function (ids: string[]): Record<string, T> {
    const [data, setData] = useState<Record<string, T>>({})
    // Stable dependency for the effect, regardless of array identity
    const idsKey = JSON.stringify(ids)

    useEffect(() => {
      let cancelled = false
      postSanityRoute<T[]>(route, { ids: JSON.parse(idsKey) })
        .then((result) => {
          if (cancelled) {
            return
          }
          setData(Object.fromEntries(result.map((d) => [d._id, d])))
        })
        .catch((err) => {
          console.error(err)
        })
      return () => {
        cancelled = true
      }
    }, [idsKey])

    return data
  }
}

export const useSanityArticles = createHook('/api/sanity/articles')
export const useSanityCollections = createHook('/api/sanity/collections')

export function fetchSanityContributorArticlesPage(
  userId: string,
  cursor?: ContributorArticlesCursor,
): Promise<ContributorArticlesPage> {
  return postSanityRoute('/api/sanity/contributor-articles', {
    userId,
    cursor,
  })
}

export function useSanityContributorArticleCount(userId: string) {
  const [count, setCount] = useState<number>()

  useEffect(() => {
    let cancelled = false

    postSanityRoute<number>('/api/sanity/contributor-article-count', {
      userId,
    })
      .then((result) => {
        if (!cancelled) setCount(result ?? 0)
      })
      .catch((error) => {
        console.error(error)
        if (!cancelled) setCount(0)
      })

    return () => {
      cancelled = true
    }
  }, [userId])

  return { count: count ?? 0, loading: count === undefined }
}
