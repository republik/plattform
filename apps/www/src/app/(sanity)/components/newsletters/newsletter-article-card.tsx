'use client'

import FollowCollectionContainer from '@/app/(sanity)/components/follow/follow-collection-container'
import {
  NewsletterSubscribeButton,
  type NewsletterSignupPlacement,
} from '@/app/(sanity)/components/newsletters/newsletter-subscribe'
import type { ArticleNewsletter } from '@/app/(sanity)/lib/types'
import { urlFor } from '@/app/(sanity)/lib/urlFor'
import { useTrackEvent } from '@/app/lib/analytics/event-tracking'
import { useTranslation } from '@/lib/withT'
import { css } from '@republik/theme/css'
import { useEffect } from 'react'

function NewsletterArticleCard({
  newsletter,
  placement,
}: {
  newsletter: ArticleNewsletter
  placement: NewsletterSignupPlacement
}) {
  const { t } = useTranslation()
  const trackEvent = useTrackEvent()

  // Fires when the card is rendered, not when it scrolls into view.
  useEffect(() => {
    trackEvent({
      action: 'Newsletter Signup is showing',
      name: newsletter.title,
      placement,
    })
  }, [trackEvent, newsletter.title, placement])

  return (
    <FollowCollectionContainer>
      <div
        className={css({
          background: 'background',
          color: 'text',
          textAlign: 'left',
          position: 'relative',
          display: 'flex',
          gap: 4,
          height: '100%',
          width: '100%',
          flexDirection: 'column',
          md: {
            flexDirection: 'row',
          },
        })}
      >
        {newsletter.image?.asset ? (
          <img
            className={css({
              flex: '0 0 1',
              alignSelf: 'flex-start',
              width: 64,
              md: {
                width: 104,
                mx: '4',
              },
            })}
            src={urlFor(newsletter.image).width(192).url()}
            alt=''
          />
        ) : null}
        <div className={css({ md: { mr: '136px' } })}>
          <h3
            className={css({
              textStyle: 'subtitleBold',
              lineHeight: 1.2,
            })}
          >
            {newsletter.title} {t('newsletters/postbox')}
          </h3>
          <p className={css({ textStyle: 'airy', my: 1 })}>
            {newsletter.description}
          </p>
          <p className={css({ color: 'textSoft', mb: '4' })}>
            {newsletter.frequency}
          </p>
          <NewsletterSubscribeButton
            newsletter={newsletter}
            placement={placement}
          />
        </div>
      </div>
    </FollowCollectionContainer>
  )
}

export default NewsletterArticleCard
