import { NEWSLETTER_QUERY } from '@/app/(sanity)/groq/newsletter-query'
import { sanityClientFetch } from '@/app/(sanity)/lib/fetch'
import { getMe } from '@/app/lib/auth/me'
import { css } from '@republik/theme/css'
import NewsletterArticleCard from './newsletter-article-card'

export async function NewsletterArticleBlock({
  value,
}: {
  value: { newsletter: { _ref: string } }
}) {
  const [newsletter, { hasActiveMembership }] = await Promise.all([
    sanityClientFetch(
      NEWSLETTER_QUERY,
      { id: value.newsletter._ref },
      { tag: 'newsletter-article-block' },
    ),
    getMe(),
  ])

  // we only show the block to non-members
  if (hasActiveMembership || !newsletter) {
    return null
  }

  return (
    <div
      className={css({
        mt: '12',
        mb: '4',
        borderBottomWidth: '1px',
        borderBottomStyle: 'solid',
        borderBottomColor: 'text',
      })}
    >
      <NewsletterArticleCard
        newsletter={newsletter}
        placement='article-inline'
      />
    </div>
  )
}
