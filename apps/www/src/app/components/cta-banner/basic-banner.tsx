'use client'

import Link from '@/app/components/ui/link'
import { CDN_FRONTEND_BASE_URL } from '@/lib/constants'
import { IconClose } from '@republik/icons'
import { css } from '@republik/theme/css'

type RegularBannerProps = {
  id: string
  payload: {
    text: string
    linkHref: string
    linkLabel: string
    textColor?: string | null
    backgroundColor?: string | null
    illustration?: string | null
  }
  handleAcknowledge: (id: string) => void
}

export function CTABasicBanner({
  id,
  payload,
  handleAcknowledge,
}: RegularBannerProps) {
  const { text, linkHref, linkLabel, backgroundColor, textColor, illustration } =
    payload
  return (
    <div
      className={css({
        backgroundColor: 'text',
        color: 'pageBackground',
      })}
      style={{
        backgroundColor: backgroundColor ?? undefined,
        color: textColor ?? undefined,
      }}
    >
      <div
        className={css({
          display: 'flex',
          flexDirection: 'row',
          alignItems: 'flex-start',
          gap: '1rem',
          margin: '0 auto',
          maxWidth: '60ch',
          padding: '2rem 1rem',
          md: {
            gap: '2rem',
          },
        })}
      >
        {illustration && (
          <img
            src={`${CDN_FRONTEND_BASE_URL}/static/cta/${illustration}`}
            alt=''
            className={css({
              flexShrink: 0,
              width: '56px',
              md: {
                width: '80px',
              },
            })}
          />
        )}
        <div
          className={css({
            flexGrow: 1,
            '& > p': {
              margin: 0,
              marginBottom: '0.5em',
            },
            '& > a': {
              color: 'inherit',
              textDecoration: 'underline',
            },
          })}
        >
          <p>{text}</p>
          <Link href={linkHref} onClick={() => handleAcknowledge(id)}>
            {linkLabel}
          </Link>
        </div>
        <button
          className={css({
            flexShrink: 0,
            height: '2rem',
            width: '2rem',
            cursor: 'pointer',
          })}
          onClick={() => handleAcknowledge(id)}
        >
          <IconClose size='1.5rem' className={css({ fill: 'currentColor' })} />
        </button>
      </div>
    </div>
  )
}
