import { NEWSLETTER_QUERY } from '@/app/(sanity)/groq/newsletter-query'
import { sanityClientFetch } from '@/app/(sanity)/lib/fetch'
import { css } from '@republik/theme/css'
import NewsletterArticleCard from './newsletter-article-card'

export async function NewsletterArticleBlock({
  value,
}: {
  value: { newsletter: { _ref: string } }
}) {
  const newsletter = await sanityClientFetch(
    NEWSLETTER_QUERY,
    { id: value.newsletter._ref },
    { tag: 'newsletter-article-block' },
  )

  if (!newsletter) {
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
      <NewsletterArticleCard newsletter={newsletter} />
    </div>
  )
}
