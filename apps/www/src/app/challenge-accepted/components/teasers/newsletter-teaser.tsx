import { css } from '@republik/theme/css'
import Link from '@/app/components/ui/link'
import { hasContent } from '@/app/(sanity)/components/portable-text/helpers/hasContent'
import { InlinePortableText } from '@/app/(sanity)/components/portable-text/render'
import { CHALLENGE_ACCEPTED_TEASER_QUERY } from '@/app/(sanity)/groq/challenge-accepted-teaser-query'
import { sanityClientFetch } from '@/app/(sanity)/lib/fetch'
import { getMe } from '@/app/lib/auth/me'

type NewsletterProps = {
  path: string
}

export const NewsletterTeaser = async ({ path }: NewsletterProps) => {
  try {
    const article = await sanityClientFetch(CHALLENGE_ACCEPTED_TEASER_QUERY, {
      slug: path,
    })

    if (!article) {
      const { me } = await getMe()

      // Show warning to editors
      if (
        me?.roles.some((role) =>
          ['editor', 'moderator', 'admin'].includes(role),
        ) ||
        process.env.NODE_ENV === 'development'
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
    return (
      <Link
        href={path}
        className={css({ color: 'text', textDecoration: 'none' })}
      >
        <div
          className={css({
            padding: '6',
            background: 'overlay',
          })}
        >
          <p>Newsletter</p>
          <h3 className={css({ textStyle: 'newsletterTeaserTitle', mb: '4' })}>
            <InlinePortableText value={article.title} />
          </h3>
          {hasContent(article.description) && (
            <p className={css({ textStyle: 'teaserLeadSans', mb: '4' })}>
              <InlinePortableText value={article.description} />
            </p>
          )}
          <p
            className={css({
              // textStyle: 'teaserLeadSans',
              textDecoration: 'underline',
            })}
          >
            Weiterlesen
          </p>
        </div>
      </Link>
    )
  } catch (e) {
    return null
  }
}
