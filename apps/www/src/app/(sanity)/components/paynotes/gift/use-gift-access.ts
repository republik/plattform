'use client'

import type { VerifiedGiftToken } from '@/app/api/gift-token/types'
import { useEffect, useMemo, useState } from 'react'
import {
  getGiftAccess,
  isGiftAccessValid,
  storeGiftAccess,
  type GiftVerification,
} from './gift-access'

export async function verifyGiftToken(
  token: string,
): Promise<GiftVerification> {
  try {
    const res = await fetch(
      `/api/gift-token?token=${encodeURIComponent(token)}`,
    )
    // the server responds with 404 for invalid tokens,
    // 200 for valid ones, and 500 for server errors
    if (res.status === 404) {
      return { status: 'invalid' }
    }
    if (!res.ok) {
      return { status: 'error' }
    }
    const result: VerifiedGiftToken = await res.json()
    return { status: 'valid', ...result }
  } catch {
    return { status: 'error' }
  }
}

/**
 * The `?gift=` token this page was opened with, and what checking it
 * returned. Belongs to the URL, not the article: it exists even when the
 * token is invalid or names another article, so no access is stored for it.
 * Used for analytics only; access itself comes from the stored entry.
 */
export type GiftVisit = {
  token: string
  verification: GiftVerification
}

export type GiftAccessState = {
  /** The article is unlocked: a redeemed link that hasn't run out. */
  hasGiftAccess: boolean
  /** A link for this article was redeemed, but it has run out. */
  giftExpired: boolean
  giftVisit: GiftVisit | null
}

/**
 * Redeems a `?gift=` token and reports whether the article on screen is
 * unlocked by one.
 *
 * The token comes from the URL the recipient followed, the document id from
 * the article itself (see `ContentWall`). The token's signature is checked on
 * the server (`/api/gift-token`), and access is granted only for the article
 * the signed token names, so editing the URL can't move it to another piece
 * or push its expiry out.
 */
export function useGiftAccess(
  token: string | null,
  documentId: string | null,
): GiftAccessState {
  // localStorage isn't reactive, so redemptions bump this to re-read it.
  const [redemptions, setRedemptions] = useState(0)
  const [giftVisit, setGiftVisit] = useState<GiftVisit | null>(null)

  useEffect(() => {
    setGiftVisit(null)
    if (!token) {
      return
    }
    let cancelled = false
    verifyGiftToken(token).then((verification) => {
      if (cancelled) {
        return
      }
      if (verification.status === 'valid') {
        // Stored even when it has run out, so a later visit still says so.
        storeGiftAccess({
          token,
          documentId: verification.documentId,
          expiresAt: verification.expiresAt,
        })
        setRedemptions((n) => n + 1)
      }
      setGiftVisit({ token, verification })
    })
    return () => {
      cancelled = true
    }
  }, [token])

  const access = useMemo(() => {
    const giftAccess = getGiftAccess(documentId)
    if (!giftAccess) {
      return { hasGiftAccess: false, giftExpired: false }
    }
    const valid = isGiftAccessValid(giftAccess)
    return { hasGiftAccess: valid, giftExpired: !valid }
    // `redemptions` stands in for the localStorage write above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentId, redemptions])

  return { ...access, giftVisit }
}
