'use client'

import { usePaynotes } from '@/app/(sanity)/components/paynotes/paynotes-context'
import { Logo } from '@/app/components/layout/header/logo'
import { Button } from '@/app/components/ui/button'
import {
  EventTrackingContext,
  useTrackEvent,
} from '@/app/lib/analytics/event-tracking'

import * as Dialog from '@radix-ui/react-dialog'
import { css } from '@republik/theme/css'
import { usePathname } from 'next/navigation'
import { useState } from 'react'

function GiftOverlayDialog() {
  const trackEvent = useTrackEvent()
  const [isOpen, setIsOpen] = useState<boolean>(true)

  return (
    <Dialog.Root open={isOpen} onOpenChange={setIsOpen}>
      <Dialog.Portal>
        <Dialog.Overlay
          data-theme='light'
          className={css({
            backgroundColor: 'overlayBlocking',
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
            onEscapeKeyDown={() =>
              trackEvent({
                action: 'Closed via escape key',
              })
            }
            onPointerDownOutside={(event) => event.preventDefault()}
            aria-describedby={undefined}
            className={css({
              position: 'relative',
              background: 'background',
              px: '4',
              py: '8',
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
            <div
              data-testid='paynote-overlay'
              className={css({
                margin: '0 auto',
                maxW: 'narrow',
                textStyle: 'serifRegular',
                lineHeight: 1.6,
                fontSize: 'l',
                display: 'flex',
                flexDir: 'column',
                gap: '4',
                textAlign: 'center',
                alignItems: 'center',
                justifyContent: 'center',
              })}
            >
              <div className={css({ width: '108px', mb: '4' })}>
                <Logo />
              </div>
              <img width={82} height='auto' src='/static/regwall/gift.svg' />
              <Dialog.Title asChild>
                <h2
                  className={css({
                    textStyle: 'subtitleBold',
                    fontSize: 'xl',
                  })}
                >
                  Jemand denkt an Sie…
                </h2>
              </Dialog.Title>

              <p
                className={css({
                  textStyle: 'airy',
                  py: '4',
                  fontSize: 'base',
                })}
              >
                … und hat Ihnen den Zugang zu diesem Beitrag geschenkt. Wir
                wünschen Ihnen eine spannende Lektüre und anregende Gespräche!
              </p>

              <Dialog.Close
                onClick={() => {
                  trackEvent({
                    action: 'Closed via "Not now"',
                  })
                }}
              >
                <Button>Jetzt lesen or hören</Button>
              </Dialog.Close>
            </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export function GiftOverlay() {
  const { paynoteKind } = usePaynotes()
  const pathname = usePathname()

  const showOverlay = paynoteKind === 'GIFT_PAYNOTE'

  return showOverlay ? (
    <EventTrackingContext category='GiftPaynote'>
      <GiftOverlayDialog key={pathname} />
    </EventTrackingContext>
  ) : null
}
