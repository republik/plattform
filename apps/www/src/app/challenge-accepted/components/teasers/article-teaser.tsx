import { hasContent } from '@/app/(sanity)/components/portable-text/helpers/hasContent'
import { InlinePortableText } from '@/app/(sanity)/components/portable-text/render'
import { formatContributors } from '@/app/(sanity)/components/teaser/_shared/teaser-byline'
import { TeaserImage } from '@/app/(sanity)/components/teaser/_shared/teaser-image'
import { CHALLENGE_ACCEPTED_TEASER_QUERY } from '@/app/(sanity)/groq/challenge-accepted-teaser-query'
import { sanityClientFetch } from '@/app/(sanity)/lib/fetch'
import { getMe } from '@/app/lib/auth/me'
import { PUBLIC_BASE_URL } from '@/lib/constants'
import { css } from '@republik/theme/css'
import Link from '@/app/components/ui/link'
import Image from 'next/image'
import { vstack } from '@republik/theme/patterns'

type ArticleProps = {
  path: string
  image?: { url: string; height?: number; width?: number }
}

export const ArticleTeaser = async ({ path, image }: ArticleProps) => {
  try {
    // To support path with query params, we use the URL API
    // and extract the pathname from it.
    const { pathname } = new URL(path, PUBLIC_BASE_URL)
    const article = await sanityClientFetch(CHALLENGE_ACCEPTED_TEASER_QUERY, {
      slug: pathname,
    })

    if (!article) {
      const { me } = await getMe()

      // Show warning to editors
      if (
        me?.roles.some((role) =>
          ['editor', 'moderator', 'admin'].includes(role),
        )
      ) {
        return (
          <div
            className={css({
              background: 'hotpink',
              textStyle: 'h1Sans',
              fontWeight: 'bold',
              p: '4',
            })}
          >
            Beitrag nicht gefunden: {path}
          </div>
        )
      }
      return null
    }

    const credits = formatContributors(article)

    return (
      <Link
        href={path}
        className={css({ color: 'text.white', textDecoration: 'none' })}
      >
        <div
          className={css({
            background: 'challengeAccepted.blue',
            color: 'text.white',
          })}
        >
          {image ? (
            <Image
              alt=''
              src={image.url}
              width={image.width}
              height={image.height}
              className={css({
                width: 'full',
                height: 'auto',
                objectFit: 'contain',
              })}
            />
          ) : (
            <TeaserImage
              image={article.image}
              alt=''
              width={1200}
              height={900}
            />
          )}
          <div
            className={vstack({
              gap: '4',
              p: { base: '8', md: '12' },
              textAlign: 'center',
              textStyle: 'serif',
            })}
          >
            <h3 className={css({ textStyle: 'teaserTitle' })}>
              <InlinePortableText value={article.title} />
            </h3>
            {hasContent(article.description) && (
              <p className={css({ textStyle: 'teaserLead' })}>
                <InlinePortableText value={article.description} />
              </p>
            )}
            {credits && (
              <p className={css({ textStyle: 'teaserCredits' })}>{credits}</p>
            )}
          </div>
        </div>
      </Link>
    )
  } catch (e) {
    return null
  }
}
