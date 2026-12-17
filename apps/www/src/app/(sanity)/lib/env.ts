/**
 * Note: this file is also imported client-side, so never expose non-public env vars here.
 */

export const projectId = process.env.NEXT_PUBLIC_SANITY_PROJECT_ID
export const dataset = process.env.NEXT_PUBLIC_SANITY_DATASET
export const studioUrl = process.env.NEXT_PUBLIC_SANITY_STUDIO_URL
export const assetCdnBaseUrl = process.env.NEXT_PUBLIC_SANITY_ASSET_CDN_BASE_URL

if (!projectId) throw new Error('Missing NEXT_PUBLIC_SANITY_PROJECT_ID')
if (!dataset) throw new Error('Missing NEXT_PUBLIC_SANITY_DATASET')
if (!studioUrl) throw new Error('Missing NEXT_PUBLIC_SANITY_STUDIO_URL')
