'use client'

import { GiftActionMenu } from '@/app/(sanity)/components/article-actions/gift-action'
import { Menu, menuItemStyle } from '@/app/components/ui/responsive-menu'
import { useTrackEvent } from '@/app/lib/analytics/event-tracking'
import { usePlatformInformation } from '@/app/lib/hooks/usePlatformInformation'
import { usePostMessage } from '@/app/lib/hooks/usePostMessage'
import { PUBLIC_BASE_URL } from '@/lib/constants'
import { useTranslation } from '@/lib/withT'
import { css } from '@republik/theme/css'
import copyToClipboard from 'clipboard-copy'
import { Gift, Link, Share as ShareIcon } from 'lucide-react'
import { useState } from 'react'
import {
  ACTION_ICON_SIZE,
  actionLabelStyle,
  actionStyle,
  noteStyle,
} from './action-style'
import { getShareTargets } from './share-targets'

export type ShareActionProps = {
  title: string
  path: string
  documentId: string
}

export function ShareAction({ title, path, documentId }: ShareActionProps) {
  const { t } = useTranslation()
  const url = new URL(path, PUBLIC_BASE_URL).toString()
  const emailSubject = t('article/share/emailSubject', { title })
  const label = t('article/actions/share/label')
  const { isNativeApp } = usePlatformInformation()
  const postMessage = usePostMessage()
  const trackEvent = useTrackEvent()
  const [linkCopied, setLinkCopied] = useState(false)
  const [showGiftAction, setShowGiftAction] = useState(false)

  // The app has its own native share sheet — no picker to render, just hand
  // the URL over.
  if (isNativeApp) {
    return (
      <button
        className={actionStyle}
        onClick={() => {
          trackEvent({ action: 'shareNative', name: url })
          postMessage({
            type: 'share',
            payload: {
              title,
              message: t('article/actions/share/note'),
              url,
              subject: emailSubject,
              dialogTitle: label,
            },
          })
        }}
        type='button'
      >
        <ShareIcon size={ACTION_ICON_SIZE} />
        <span className={actionLabelStyle}>{label}</span>
      </button>
    )
  }

  const shareLinks = getShareTargets(url, emailSubject)

  return (
    <Menu.Root modal={false} onOpenChange={() => setShowGiftAction(false)}>
      <Menu.Trigger aria-label={label} className={actionStyle}>
        <ShareIcon size={ACTION_ICON_SIZE} />
        <span className={actionLabelStyle}>{label}</span>
      </Menu.Trigger>
      <Menu.Content
        title={showGiftAction ? t('article/actions/gift/label') : label}
      >
        {showGiftAction ? (
          <GiftActionMenu title={title} path={path} documentId={documentId} />
        ) : (
          <>
            <p className={noteStyle}>{t('article/actions/share/note')}</p>
            <Menu.Item asChild>
              <a
                className={menuItemStyle}
                href={url}
                onClick={(e) => {
                  e.preventDefault()
                  trackEvent({ action: 'shareButton:copyLink', name: url })
                  copyToClipboard(url).then(() => setLinkCopied(true))
                }}
              >
                <Link size={ACTION_ICON_SIZE} />
                {linkCopied
                  ? t('article/actions/link/copied')
                  : t('article/actions/link/copy')}
              </a>
            </Menu.Item>
            {shareLinks.map(({ name, href, icon: Icon, label }) => (
              <Menu.Item asChild key={name}>
                <a
                  className={menuItemStyle}
                  href={href}
                  onClick={() =>
                    trackEvent({ action: `shareButton:${name}`, name: url })
                  }
                  rel='noreferrer'
                  target='_blank'
                >
                  <Icon size={ACTION_ICON_SIZE} />
                  {label}
                </a>
              </Menu.Item>
            ))}
            <div
              className={css({
                backgroundColor: 'text',
                color: 'background',
                padding: '4',
                display: 'flex',
                flexDirection: 'row',
                gap: '4',
                alignItems: 'center',
                cursor: 'pointer',
                mt: '4',
              })}
              onClick={() => setShowGiftAction(true)}
            >
              <div
                className={css({
                  backgroundColor: 'background',
                  color: 'text',
                  borderRadius: '100%',
                  aspectRatio: '1/1',
                  padding: '2',
                })}
              >
                <Gift size={24} />
              </div>
              <div>
                <h4>
                  <b>{t('article/actions/share/giftTeaser/title')}</b>
                </h4>
                <p className={css({ fontSize: 's', lineHeight: '1' })}>
                  {t('article/actions/share/giftTeaser/description')}
                </p>
              </div>
            </div>
            {/* Just a trick to extend the black over the variable padding of the bottom sheet of the responsive menu */}
            <div
              className={css({
                backgroundColor: 'text',
                position: 'absolute',
                height: '60px',
                left: '0',
                right: '0',
                md: {
                  height: '2',
                },
              })}
            />
          </>
        )}
      </Menu.Content>
    </Menu.Root>
  )
}
