'use client'

import { usePaynotes } from '@/app/(sanity)/components/paynotes/paynotes-context'

import { PaynoteContainer } from '@/app/components/ui/containers'
import {
  EventTrackingContext,
  useTrackEvent,
} from '@/app/lib/analytics/event-tracking'
import { useMe } from '@/lib/context/MeContext'
import { css } from '@republik/theme/css'
import { useEffect } from 'react'

import { getMeteringData } from '../article-metering'

import Offers from './offers'
import Trial from './trial'

const Regwall = () => {
  const trackEvent = useTrackEvent()
  const { trialStatus } = useMe()

  useEffect(() => {
    trackEvent({
      action: 'is showing',
    })
  }, [trackEvent])

  return (
    <div
      className={css({
        mb: '-24',
        gridColumn: 'full',
        md: {
          gridColumn: 'content',
        },
      })}
    >
      <PaynoteContainer testId='regwall-inline'>
        <Trial />
        <Offers
          additionalShopParams={{
            rep_ui_component: 'regwall-inline',
            rep_trial_status: trialStatus,
            ...getMeteringData('rep_'),
          }}
        />
      </PaynoteContainer>
    </div>
  )
}

const RegwallWithEvents = () => {
  const { paynoteKind } = usePaynotes()

  if (paynoteKind !== 'GIFT_PAYNOTE') return null

  return (
    <EventTrackingContext category='RegwallInline'>
      <Regwall />
    </EventTrackingContext>
  )
}

export default RegwallWithEvents
