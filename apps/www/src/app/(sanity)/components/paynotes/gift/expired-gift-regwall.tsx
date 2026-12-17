'use client'

import { usePaynotes } from '@/app/(sanity)/components/paynotes/paynotes-context'
import Login from '@/app/(sanity)/components/paynotes/regwall/login'
import TrialForm from '@/app/components/auth/trial'
import { PaynoteSection } from '@/app/components/ui/containers'
import { EventTrackingContext } from '@/app/lib/analytics/event-tracking'
import { CDN_FRONTEND_BASE_URL } from '@/lib/constants'
import { useTranslation } from '@/lib/withT'

import * as Dialog from '@radix-ui/react-dialog'
import { css } from '@republik/theme/css'
import { usePathname } from 'next/navigation'
import { useEffect } from 'react'
import { GIFT_LINK_EVENT, useGiftTracking } from './use-gift-tracking'

function GiftExpiredHeader() {
  const { t } = useTranslation()
  return (
    <div
      className={css({
        display: 'flex',
        flexDir: 'column',
        gap: '4',
        pb: '4',
      })}
    >
      <Login />
      <img
        width={141}
        height={141}
        className={css({ mx: 'auto' })}
        src={`${CDN_FRONTEND_BASE_URL}/static/regwall/clam-closes_simple.gif`}
      />
      <h2>{t('paynotes/gift/expired/title')}</h2>
      <div className={css({ textStyle: 'airy' })}>
        <p
          dangerouslySetInnerHTML={{
            __html: t(`regwall/header/description`),
          }}
        />
      </div>
    </div>
  )
}

function ExpiredGiftDialog() {
  const trackGift = useGiftTracking()

  useEffect(() => {
    trackGift({ action: 'expired' })
  }, [trackGift])

  return (
    <Dialog.Root open={true}>
      <Dialog.Portal>
        <Dialog.Overlay
          data-theme='light'
          className={css({
            backgroundColor: 'overlay',
            position: 'fixed',
            color: 'text',
            inset: 0,
            display: 'grid',
            placeItems: 'end stretch',
            overflowY: 'auto',
            zIndex: 9999,

            _stateOpen: { animation: 'fadeIn' },
            _stateClosed: {
              animation: 'fadeOut',
            },
          })}
        >
          <Dialog.Content
            onEscapeKeyDown={(event) => event.preventDefault()}
            onPointerDownOutside={(event) => event.preventDefault()}
            aria-describedby={undefined}
            className={css({
              boxShadow: 'sm',
              mt: '15dvh',
              _stateOpen: {
                animation: 'fadeIn',
              },
              _stateClosed: {
                animation: 'fadeOut',
              },
            })}
          >
            <PaynoteSection background={'colors.background'}>
              <TrialForm renderBefore={<GiftExpiredHeader />} />
            </PaynoteSection>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export function ExpiredGiftRegwall() {
  const { paynoteKind } = usePaynotes()
  const pathname = usePathname()

  const showOverlay = paynoteKind === 'GIFT_REGWALL'

  return showOverlay ? (
    <EventTrackingContext category={GIFT_LINK_EVENT}>
      <ExpiredGiftDialog key={pathname} />
    </EventTrackingContext>
  ) : null
}
