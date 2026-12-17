'use client'

import { useEffect, useRef } from 'react'
import {
  classifyGiftVisit,
  getExistingGiftAccess,
  isGiftVisitTracked,
  markGiftVisitTracked,
} from './gift-access'
import type { GiftVisit } from './use-gift-access'
import { useGiftTracking } from './use-gift-tracking'

/**
 * Sends one event for the gift link this page was opened with, once
 * membership and the article are known. Redemptions are remembered per token
 * in this browser; invalid links are counted on every visit.
 */
export function useGiftVisitTracking({
  giftVisit,
  documentId,
  ready,
  isMember,
  hasAllowlistAccess,
  isOpenArticle,
}: {
  giftVisit: GiftVisit | null
  documentId: string | null
  /** False while membership is still loading. */
  ready: boolean
  isMember: boolean
  hasAllowlistAccess: boolean
  isOpenArticle: boolean
}) {
  const trackGift = useGiftTracking()
  const handledGiftVisit = useRef<GiftVisit | null>(null)

  useEffect(() => {
    if (!ready || !giftVisit || !documentId) {
      return
    }
    if (handledGiftVisit.current === giftVisit) {
      return
    }
    handledGiftVisit.current = giftVisit

    const event = classifyGiftVisit({
      verification: giftVisit.verification,
      documentId,
      existingAccess: getExistingGiftAccess({
        isMember,
        hasAllowlistAccess,
        isOpenArticle,
      }),
      alreadyTracked: isGiftVisitTracked(documentId, giftVisit.token),
    })
    if (!event) {
      return
    }
    trackGift(event)
    if (event.action !== 'invalid') {
      markGiftVisitTracked(documentId, giftVisit.token)
    }
  }, [
    ready,
    giftVisit,
    documentId,
    isMember,
    hasAllowlistAccess,
    isOpenArticle,
    trackGift,
  ])
}
