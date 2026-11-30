import { ContentWall } from '@/app/(sanity)/[...path]/components/content-wall'
import { ArticleActionsProvider } from '@/app/(sanity)/components/article-actions/article-actions-context'
import { ArticleBottomActions } from '@/app/(sanity)/components/article-actions/article-bottom-actions'
import { ArticleFloatingActions } from '@/app/(sanity)/components/article-actions/article-floating-actions'
import { ArticleTopActions } from '@/app/(sanity)/components/article-actions/article-top-actions'
import { CoverAudioButton } from '@/app/(sanity)/components/article-actions/cover-audio-button'
import { collectionsDocumentId } from '@/app/(sanity)/components/article-actions/document-id'
import { ReadingPositionTracker } from '@/app/(sanity)/components/article-actions/reading-position-tracker'
import { EditLink } from '@/app/(sanity)/components/edit-link'
import FollowArticle from '@/app/(sanity)/components/follow/follow-article'
import { AutomaticRecommendations } from '@/app/(sanity)/components/next-reads/automatic-recommendations'
import { EditorsRecommendations } from '@/app/(sanity)/components/next-reads/editors-recommendations'
import PaynoteInline from '@/app/(sanity)/components/paynotes/paynote/paynote-inline'
import { WelcomeBanner } from '@/app/(sanity)/components/paynotes/paynotes-in-trial/welcome'
import RegwallInline from '@/app/(sanity)/components/paynotes/regwall/inline'
import { EditorialImage } from '@/app/(sanity)/components/portable-text/editorial-image'
import { hasContent } from '@/app/(sanity)/components/portable-text/helpers/hasContent'
import { InlinePortableText } from '@/app/(sanity)/components/portable-text/render'
import { ArticlePortableText } from '@/app/(sanity)/components/portable-text/renderArticle'
import { ProlitterisTracking } from '@/app/(sanity)/components/prolitteris-tracking'
import { SeriesMenu } from '@/app/(sanity)/components/series-menu'
import { TeaserSmallPreviewLink } from '@/app/(sanity)/components/teaser-small-preview-link'
import { Theme } from '@/app/(sanity)/components/theme'
import type { ArticleDocumentType } from '@/app/(sanity)/groq/document-query'
import type { TeaserSmallFragmentType } from '@/app/(sanity)/groq/teaser-small-fragment'
import { LoginPopup } from '@/app/components/auth/login/login-popup'
import Link from '@/app/components/ui/link'
import { EventTrackingContext } from '@/app/lib/analytics/event-tracking'
import { css, cx } from '@republik/theme/css'
import { editorialContent } from '@republik/theme/recipes'
import { Suspense } from 'react'

export default async function ArticleDocument({
  article,
  isPreview,
}: {
  article: ArticleDocumentType
  isPreview?: boolean
}) {
  const {
    slug,
    theme,
    cover,
    heading,
    title,
    description,
    byline,
    articleCollection,
    readingAccess,
    repoId,
    podcast,
  } = article
  const seriesId = articleCollection?.series && articleCollection?._id
  const documentId = collectionsDocumentId(article)

  return (
    <EventTrackingContext category='Article'>
      <Theme theme={theme} />
      {seriesId && <SeriesMenu slug={slug} />}
      {!isPreview && (
        <>
          <LoginPopup />
          <WelcomeBanner />
          <ProlitterisTracking
            sanityId={article._id}
            repoId={repoId}
            path={slug}
          />
        </>
      )}
      <ArticleActionsProvider>
        <article
          // Puts the whole app in dark mode (see the `dark` condition in preset-republik.ts).
          data-force-theme={theme?.darkMode ? 'dark' : undefined}
          className={cx(
            editorialContent({
              theme: theme?.name,
            }),
            isPreview &&
              css({
                pb: '16',
              }),
          )}
        >
          {cover && (
            <EditorialImage value={cover}>
              {podcast?._id && (
                <CoverAudioButton audioItem={article.audioItem} />
              )}
            </EditorialImage>
          )}

          {heading && (
            <p className='page-heading'>
              <Link href={heading.slug}>
                <InlinePortableText value={heading.title} />
              </Link>
            </p>
          )}
          <h1 className='page-title'>
            <InlinePortableText value={title} />
          </h1>
          {hasContent(description) && (
            <p className='page-lead'>
              <InlinePortableText value={description} />
            </p>
          )}
          <p className='page-byline'>
            <InlinePortableText value={byline} />
          </p>

          {isPreview ? (
            <div
              className={css({
                pointerEvents: 'none',
              })}
            >
              <ArticleTopActions article={article} />
            </div>
          ) : (
            <ArticleTopActions article={article} />
          )}

          <div className={css({ display: 'flex', gap: '2' })}>
            <EditLink documentId={article._id} documentType='article' />
            <TeaserSmallPreviewLink documentId={article._id} />
          </div>

          {isPreview ? (
            <ArticlePortableText value={article.content} />
          ) : (
            <>
              <ContentWall
                documentId={article._id}
                readingAccess={readingAccess}
                excerpt={
                  <ArticlePortableText value={article.content?.slice(0, 3)} />
                }
                fullContent={<ArticlePortableText value={article.content} />}
              />

              {/* End of the text: everything below is outside the measured region. */}
              <ReadingPositionTracker documentId={documentId} />

              <ArticleBottomActions article={article} />

              <PaynoteInline />
              <RegwallInline />
            </>
          )}

          <FollowArticle
            seriesId={seriesId}
            contributors={article.contributors}
            collection={article.articleCollection}
            newsletter={article.newsletter}
          />

          <EditorsRecommendations
            recommendations={
              article.articleRecommendations as TeaserSmallFragmentType[]
            }
          />
        </article>

        {!isPreview && (
          <>
            <Suspense>
              <AutomaticRecommendations currentDocumentId={article._id} />
            </Suspense>

            <ArticleFloatingActions article={article} />
          </>
        )}
      </ArticleActionsProvider>
    </EventTrackingContext>
  )
}
