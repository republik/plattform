import CampaignPaynote from '@/app/(sanity)/components/paynotes/campaign/campaign-paynote'
import { ExpiredGiftRegwall } from '@/app/(sanity)/components/paynotes/gift/expired-gift-regwall'
import { GiftOverlay } from '@/app/(sanity)/components/paynotes/gift/gift-overlay'
import { PaynoteOverlay } from '@/app/(sanity)/components/paynotes/paynote/paynote-overlay'
import { PaynotesProvider } from '@/app/(sanity)/components/paynotes/paynotes-context'
import { IpAllowlistBanner } from '@/app/components/ip-allowlist-banner'
import { NativeAppMessageSync } from '@/app/components/native-app'
import '@republik/theme/fonts.css'
import '@republik/theme/styles.css'
import { ThemeProvider } from '@/app/components/theme-provider'
import { AnalyticsProvider } from '@/app/lib/analytics/provider'
import { SyncUTMToSessionStorage } from '@/app/lib/analytics/utm-session-storage'
import { ApolloWrapper } from '@/app/lib/apollo/provider'

import AudioPlayerOrchestrator from '@/components/Audio/AudioPlayerOrchestrator'
import AudioProvider from '@/components/Audio/AudioProvider'
import AudioQueueProvider from '@/components/Audio/AudioQueueProvider'
import MediaProgressContext from '@/components/Audio/MediaProgress'
import { PUBLIC_BASE_URL } from '@/lib/constants'
import MeContextProvider from '@/lib/context/MeContext'
import UserAgentProvider from '@/lib/context/UserAgentContext'

import { css } from '@republik/theme/css'
import { Metadata } from 'next'
import { ReactNode } from 'react'

export const metadata: Metadata = {
  metadataBase: new URL(PUBLIC_BASE_URL),
  title: {
    default: 'Republik',
    template: '%s – Republik',
  },
  alternates: {
    types: {
      'application/rss+xml': [
        {
          url: '/feed.xml',
          title: 'RSS Feed',
        },
      ],
    },
  },
}

export default async function RootLayout({
  // Layouts must accept a children prop.
  // This will be populated with nested layouts or pages
  children,
}: {
  children: ReactNode
}) {
  return (
    <html
      lang='de'
      suppressHydrationWarning
      className={css({ scrollPaddingTop: '16-32' })}
    >
      <body
        className={css({
          color: 'text',
          textStyle: 'body',
          bg: 'pageBackground',
        })}
        style={{
          height: '100dvh',
        }}
      >
        <ThemeProvider>
          <ApolloWrapper>
            <MeContextProvider>
              <UserAgentProvider>
                <AnalyticsProvider>
                  <MediaProgressContext>
                    <AudioQueueProvider>
                      <AudioProvider>
                        <PaynotesProvider>
                          <IpAllowlistBanner />
                          {children}
                          <NativeAppMessageSync />
                          <AudioPlayerOrchestrator />
                          <SyncUTMToSessionStorage />
                          <PaynoteOverlay />
                          <GiftOverlay />
                          <ExpiredGiftRegwall />
                          <CampaignPaynote />
                        </PaynotesProvider>
                      </AudioProvider>
                    </AudioQueueProvider>
                  </MediaProgressContext>
                </AnalyticsProvider>
              </UserAgentProvider>
            </MeContextProvider>
          </ApolloWrapper>
        </ThemeProvider>
      </body>
    </html>
  )
}
