'use client'

import { useTrackEvent } from '@/app/lib/analytics/event-tracking'
import { useCallback } from 'react'
import type { GiftVisitEvent } from './gift-access'

export const GIFT_LINK_EVENT = 'GiftLink'

export type GiftEvent =
  | GiftVisitEvent
  | { action: 'created' }
  | { action: 'shared'; channel: string }
  | { action: 'expired' }
  // Same wording as the paynote overlay's close events
  | { action: 'Closed via escape key' }
  | { action: 'Closed via "Jetzt lesen oder hören"' }

/**
 * Sends a gift link event. Works without a surrounding `EventTrackingContext`,
 * since the paynotes provider sits above any. Plausible records the page of
 * every event, and `AnalyticsProvider` adds user type and client, so only the
 * gift-specific props go here. Never pass the token or the gift URL: each link
 * would become its own row in Plausible.
 */
export function useGiftTracking() {
  const trackEvent = useTrackEvent(GIFT_LINK_EVENT)

  return useCallback((event: GiftEvent) => trackEvent(event), [trackEvent])
}
