import { AudioQueueItemContent } from '@/app/(sanity)/groq/audio-queue-items-query'
import { urlFor } from '@/app/(sanity)/lib/urlFor'
import {
  AUDIO_COVER_FALLBACK_PATH,
  CDN_FRONTEND_BASE_URL,
} from '@/lib/constants'

// Absolute, unlike the in-page fallback: the native app's lock screen and the
// browser's Media Session both need a URL they can fetch on their own.
const AUDIO_COVER_FALLBACK_URL = `${CDN_FRONTEND_BASE_URL}${AUDIO_COVER_FALLBACK_PATH}`

/**
 * Edge length of the artwork handed to the native app for the lock screen /
 * Now Playing view. Large enough to stay sharp at 3x, without shipping a
 * full-resolution original to a ~300pt slot.
 */
export const AUDIO_COVER_LOCK_SCREEN_SIZE = 640

/**
 * A square cover URL for the places that need a plain string rather than an
 * element: the native app's lock-screen artwork and the browser's Media
 * Session metadata. In the UI itself the image is rendered by `TeaserImage`
 * straight from the Sanity image object, so no URL is built by hand there.
 *
 * These URLs are fetched by the OS (iOS/Android media controls), which
 * usually doesn't advertise WebP/AVIF support in its `Accept` header, so
 * `auto=format` alone would fall back to the original format — a PNG, or for
 * GIF covers a multi-MB animated GIF. The explicit `fm=jpg` takes precedence
 * over `auto=format` on the Sanity CDN, so this is always a static JPEG
 * (first frame for GIFs), which every lock screen can decode.
 */
export function audioCoverUrl(
  image: AudioQueueItemContent['image'],
  size: number,
): string {
  if (!image?.asset) {
    return AUDIO_COVER_FALLBACK_URL
  }
  try {
    return urlFor(image)
      .width(size)
      .height(size)
      .fit('crop')
      .format('jpg')
      .quality(80)
      .url()
  } catch (e) {
    console.warn(e)
    return AUDIO_COVER_FALLBACK_URL
  }
}
