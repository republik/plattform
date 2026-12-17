const GIFT_ACCESS_KEY = 'republik-gift-access'

export type GiftAccess = {
  token: string
  /** Sanity document ref, as `collectionsDocumentId()` builds it. */
  documentId: string
  expiresAt: string
  /**
   * This token's visit was already sent to analytics from this browser, so
   * reloads and later visits over the same link are not counted again.
   */
  tracked?: boolean
}

/**
 * Redeemed gift links, keyed by the article's Sanity document id. Held in
 * localStorage, so access belongs to the browser — the recipient has no
 * account. Reads are wrapped: in private mode, or with site data blocked, the
 * accessor throws instead of returning null.
 */
type GiftAccessStore = Record<string, GiftAccess>

function readStore(): GiftAccessStore {
  try {
    return JSON.parse(localStorage.getItem(GIFT_ACCESS_KEY) ?? '{}')
  } catch {
    return {}
  }
}

function writeStore(store: GiftAccessStore): void {
  try {
    localStorage.setItem(GIFT_ACCESS_KEY, JSON.stringify(store))
  } catch {
    // The reader keeps access for this page load; it won't survive a reload.
  }
}

const FORGET_AFTER_MS = 90 * 24 * 60 * 60 * 1000

export function storeGiftAccess(access: GiftAccess): void {
  const store = readStore()
  const forgetBefore = Date.now() - FORGET_AFTER_MS

  const pruned = Object.fromEntries(
    Object.entries(store).filter(
      ([, entry]) => new Date(entry.expiresAt).getTime() > forgetBefore,
    ),
  )
  const previous = store[access.documentId]
  const tracked = previous?.token === access.token && previous.tracked
  pruned[access.documentId] = tracked ? { ...access, tracked } : access
  writeStore(pruned)
}

export function isGiftVisitTracked(documentId: string, token: string): boolean {
  const entry = readStore()[documentId]
  return entry?.token === token && !!entry.tracked
}

export function markGiftVisitTracked(documentId: string, token: string): void {
  const store = readStore()
  const entry = store[documentId]
  if (entry?.token !== token) {
    return
  }
  store[documentId] = { ...entry, tracked: true }
  writeStore(store)
}

/**
 * The redeemed link for this article, live or run out; `isGiftAccessValid`
 * tells the two apart.
 */
export function getGiftAccess(documentId: string | null): GiftAccess | null {
  if (!documentId) {
    return null
  }
  return readStore()[documentId] ?? null
}

export function isGiftAccessValid(access: GiftAccess | null): boolean {
  return !!access && new Date(access.expiresAt) > new Date()
}

export type GiftVerification =
  | { status: 'valid'; documentId: string; expiresAt: string }
  | { status: 'invalid' }
  /** The check itself failed (network, server); validity unknown. */
  | { status: 'error' }

export type ExistingGiftAccess = 'member' | 'allowlist' | 'open'

/** First match wins, in the order the paynote logic checks them. */
export function getExistingGiftAccess({
  isMember,
  hasAllowlistAccess,
  isOpenArticle,
}: {
  isMember: boolean
  hasAllowlistAccess: boolean
  isOpenArticle: boolean
}): ExistingGiftAccess | null {
  if (isMember) {
    return 'member'
  }
  if (hasAllowlistAccess) {
    return 'allowlist'
  }
  if (isOpenArticle) {
    return 'open'
  }
  return null
}

export type GiftVisitEvent =
  | { action: 'redeemed' }
  | { action: 'openedWithAccess'; reason: ExistingGiftAccess }
  | { action: 'invalid'; reason: 'signature' | 'otherArticle' }

/**
 * What a visit over a gift link amounts to, for analytics. `null` when there
 * is nothing to count: the check failed, the visit was counted before, or the
 * link has run out (the expired message counts those itself).
 */
export function classifyGiftVisit({
  verification,
  documentId,
  existingAccess,
  alreadyTracked,
  now = new Date(),
}: {
  verification: GiftVerification
  documentId: string
  existingAccess: ExistingGiftAccess | null
  alreadyTracked: boolean
  now?: Date
}): GiftVisitEvent | null {
  if (verification.status === 'error') {
    return null
  }
  if (verification.status === 'invalid') {
    return { action: 'invalid', reason: 'signature' }
  }
  if (verification.documentId !== documentId) {
    return { action: 'invalid', reason: 'otherArticle' }
  }
  if (new Date(verification.expiresAt) <= now || alreadyTracked) {
    return null
  }
  if (existingAccess) {
    return { action: 'openedWithAccess', reason: existingAccess }
  }
  return { action: 'redeemed' }
}
