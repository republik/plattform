'use client'

import { CreateGiftArticleTokenDocument } from '#graphql/republik-api/__generated__/gql/graphql'
import { Menu, menuItemStyle } from '@/app/components/ui/responsive-menu'
import { Spinner } from '@/app/components/ui/spinner'
import { useTrackEvent } from '@/app/lib/analytics/event-tracking'
import { usePlatformInformation } from '@/app/lib/hooks/usePlatformInformation'
import { usePostMessage } from '@/app/lib/hooks/usePostMessage'
import { PUBLIC_BASE_URL } from '@/lib/constants'
import { useMe } from '@/lib/context/MeContext'
import { useTranslation } from '@/lib/withT'
import { useMutation } from '@apollo/client'
import copyToClipboard from 'clipboard-copy'
import { Gift, Link } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useInNativeApp } from '@/lib/withInNativeApp'
import {
  ACTION_ICON_SIZE,
  actionLabelStyle,
  actionStyle,
  noteStyle,
} from './action-style'
import { type ShareActionProps } from './share-action'
import { getShareTargets } from './share-targets'

/** The article URL with the signed token, as recipients open it. */
function toGiftUrl(path: string, token: string | null | undefined) {
  if (!token) {
    return null
  }
  const { inNativeApp } = useInNativeApp()
  const url = new URL(path, PUBLIC_BASE_URL)
  url.searchParams.set('gift', token)
  url.searchParams.set('utm_medium', 'giftlink')
  url.searchParams.set('utm_source', inNativeApp ? 'republik-app' : 'republik-web')
  url.searchParams.set('utm_campaign', 'giftlinks')
  url.searchParams.set('utm_content', path)
  return url.toString()
}

// This is its own component so we can also display it in the share action menu
export function GiftActionMenu({ documentId, title, path }: ShareActionProps) {
  const { t } = useTranslation()
  const emailSubject = t('article/share/emailSubject', { title })
  const trackEvent = useTrackEvent()
  const [linkCopied, setLinkCopied] = useState(false)

  const [createToken, { data, error }] = useMutation(
    CreateGiftArticleTokenDocument,
    { variables: { documentId } },
  )

  // Menu content only mounts while the menu is open, so this mints the link
  // on open. The ref keeps React's dev double-effect from minting twice.
  const requested = useRef(false)
  useEffect(() => {
    if (requested.current) {
      return
    }
    requested.current = true
    // Surfaced through `error` below
    createToken().catch(() => {})
  }, [createToken])

  const giftUrl = toGiftUrl(path, data?.createGiftArticleToken)

  return (
    <>
      <p className={noteStyle}>{t('article/actions/gift/note')}</p>
      {error ? (
        <p className={noteStyle}>{t('article/actions/gift/error')}</p>
      ) : !giftUrl ? (
        <GiftShareTargetsLoading emailSubject={emailSubject} />
      ) : (
        <GiftShareTargets
          url={giftUrl}
          emailSubject={emailSubject}
          linkCopied={linkCopied}
          onCopy={() => {
            trackEvent({ action: 'giftButton:copyLink', name: giftUrl })
            copyToClipboard(giftUrl).then(() => setLinkCopied(true))
          }}
        />
      )}
    </>
  )
}

export function GiftAction({ documentId, title, path }: ShareActionProps) {
  const { t } = useTranslation()
  const label = t('article/actions/gift/label')
  const emailSubject = t('article/share/emailSubject', { title })
  const { isNativeApp } = usePlatformInformation()
  const postMessage = usePostMessage()
  const trackEvent = useTrackEvent()

  // Inactive until membership is known or for non-members
  const { isMember, hasActiveMembership } = useMe()
  const canGift = isMember && hasActiveMembership

  const [createToken, { data, loading }] = useMutation(
    CreateGiftArticleTokenDocument,
    { variables: { documentId } },
  )
  const giftUrl = toGiftUrl(path, data?.createGiftArticleToken)

  // The app has its own share sheet: no menu, so the link is minted on the tap.
  if (isNativeApp) {
    return (
      <button
        className={actionStyle}
        disabled={loading || !canGift}
        onClick={async () => {
          // Reuse the link from an earlier tap instead of minting a new token
          const url =
            giftUrl ??
            toGiftUrl(
              path,
              (await createToken().catch(() => null))?.data
                ?.createGiftArticleToken,
            )
          if (!url) {
            return
          }
          trackEvent({ action: 'gift-article', platform: 'app', name: url })
          postMessage({
            type: 'share',
            payload: {
              title,
              url,
              message: t('article/actions/gift/note'),
              subject: emailSubject,
              dialogTitle: label,
            },
          })
        }}
        type='button'
      >
        <Gift size={ACTION_ICON_SIZE} />
        <span className={actionLabelStyle}>{label}</span>
      </button>
    )
  }

  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        aria-label={label}
        className={actionStyle}
        disabled={!canGift}
        title={
          canGift
            ? t('article/actions/gift/title')
            : t('article/actions/gift/membersOnly')
        }
      >
        <Gift size={ACTION_ICON_SIZE} />
        <span className={actionLabelStyle}>{label}</span>
      </Menu.Trigger>
      <Menu.Content title={label}>
        <GiftActionMenu title={title} path={path} documentId={documentId} />
      </Menu.Content>
    </Menu.Root>
  )
}

function GiftShareTargets({
  url,
  emailSubject,
  linkCopied,
  onCopy,
}: {
  url: string
  emailSubject: string
  linkCopied: boolean
  onCopy: () => void
}) {
  const { t } = useTranslation()
  const trackEvent = useTrackEvent()

  return (
    <>
      <Menu.Item asChild>
        <a
          className={menuItemStyle}
          href={url}
          onClick={(e) => {
            e.preventDefault()
            onCopy()
          }}
        >
          <Link size={ACTION_ICON_SIZE} />
          {linkCopied
            ? t('article/actions/link/copied')
            : t('article/actions/link/copy')}
        </a>
      </Menu.Item>
      {getShareTargets(url, emailSubject).map(
        ({ name, href, icon: Icon, label }) => (
          <Menu.Item asChild key={name}>
            <a
              className={menuItemStyle}
              href={href}
              onClick={() =>
                trackEvent({ action: `giftButton:${name}`, name: url })
              }
              rel='noreferrer'
              target='_blank'
            >
              <Icon size={ACTION_ICON_SIZE} />
              {label}
            </a>
          </Menu.Item>
        ),
      )}
    </>
  )
}

/**
 * Stands in for `GiftShareTargets` while the link is minted: the same rows,
 * disabled, so the menu doesn't grow once the link arrives.
 */
function GiftShareTargetsLoading({ emailSubject }: { emailSubject: string }) {
  const { t } = useTranslation()

  return (
    <>
      <div className={menuItemStyle} aria-live='polite' data-disabled=''>
        <Link size={ACTION_ICON_SIZE} />
        {t('article/actions/gift/loading')}
        <Spinner size='small' />
      </div>
      {getShareTargets('', emailSubject).map(({ name, icon: Icon, label }) => (
        <div
          key={name}
          className={menuItemStyle}
          aria-disabled='true'
          data-disabled=''
        >
          <Icon size={ACTION_ICON_SIZE} />
          {label}
        </div>
      ))}
    </>
  )
}
