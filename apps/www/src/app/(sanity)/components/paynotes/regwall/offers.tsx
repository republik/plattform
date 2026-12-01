import { Button } from '@/app/components/ui/button'
import { PaynoteSection } from '@/app/components/ui/containers'
import { useTrackEvent } from '@/app/lib/analytics/event-tracking'
import { getUTMSessionStorage } from '@/app/lib/analytics/utm-session-storage'
import { usePlatformInformation } from '@/app/lib/hooks/usePlatformInformation'

import { useTranslation } from '@/lib/withT'
import { css } from '@republik/theme/css'

import NativeCta from '../native-cta'

function OffersForm({
  additionalShopParams = {},
}: {
  additionalShopParams?: Record<string, string>
}) {
  const trackEvent = useTrackEvent()
  const { t } = useTranslation()

  const utmParams = getUTMSessionStorage()

  return (
    <form
      method='GET'
      action={process.env.NEXT_PUBLIC_SHOP_BASE_URL}
      onSubmit={() => {
        trackEvent({
          action: 'Regwall: Go to shop',
        })
      }}
    >
      {Object.entries(utmParams).map(([k, v]) => {
        return <input type='hidden' hidden key={k} name={k} value={v} />
      })}
      {Object.entries(additionalShopParams).map(([k, v]) => {
        return <input type='hidden' hidden key={k} name={k} value={v} />
      })}
      <Button variant='outline' size='full' type='submit'>
        {t(
          // December 2026: 22.– with the transition discount PREIS2026
          new Date() < new Date('2027-01-01T00:00:00+01:00')
            ? 'regwall/offers/cta/2026'
            : 'regwall/offers/cta',
        )}
      </Button>
      <p className={css({ textAlign: 'center', pt: '4' })}>
        {t('regwall/offers/cancellable')}
      </p>
    </form>
  )
}

function Offers({
  additionalShopParams = {},
}: {
  additionalShopParams?: Record<string, string>
}) {
  const { t } = useTranslation()
  const { isNativeApp } = usePlatformInformation()

  return (
    <PaynoteSection background='colors.background.marketingAlt'>
      <div className={css({ textStyle: 'airy' })}>
        <p
          dangerouslySetInnerHTML={{
            __html: t(`regwall/offers/description`),
          }}
        />
      </div>
      {isNativeApp ? (
        <NativeCta />
      ) : (
        <OffersForm additionalShopParams={additionalShopParams} />
      )}
    </PaynoteSection>
  )
}

export default Offers
