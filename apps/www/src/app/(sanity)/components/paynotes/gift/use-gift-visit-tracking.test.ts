import { renderHook } from '@testing-library/react'
import { markGiftVisitTracked, storeGiftAccess } from './gift-access'
import type { GiftVisit } from './use-gift-access'
import { useGiftVisitTracking } from './use-gift-visit-tracking'

const trackGift = jest.fn()
jest.mock('./use-gift-tracking', () => ({
  useGiftTracking: () => trackGift,
}))

const ARTICLE = 'sanity:article-a'
const FUTURE = '2099-01-01T00:00:00.000Z'

function validVisit(token = 't1'): GiftVisit {
  return {
    token,
    verification: { status: 'valid', documentId: ARTICLE, expiresAt: FUTURE },
  }
}

const defaults = {
  documentId: ARTICLE,
  ready: true,
  isMember: false,
  hasAllowlistAccess: false,
  isOpenArticle: false,
}

beforeEach(() => {
  localStorage.clear()
  trackGift.mockClear()
})

test('sends one redemption and remembers it', () => {
  const giftVisit = validVisit()
  storeGiftAccess({ token: 't1', documentId: ARTICLE, expiresAt: FUTURE })

  const { rerender } = renderHook((props) => useGiftVisitTracking(props), {
    initialProps: { ...defaults, giftVisit },
  })
  // A later re-render with other access data must not send again
  rerender({ ...defaults, giftVisit, isOpenArticle: true })

  expect(trackGift).toHaveBeenCalledTimes(1)
  expect(trackGift).toHaveBeenCalledWith({ action: 'redeemed' })

  // Reload: same token, fresh mount
  renderHook(() => useGiftVisitTracking({ ...defaults, giftVisit }))
  expect(trackGift).toHaveBeenCalledTimes(1)
})

test('waits until membership is known', () => {
  const giftVisit = validVisit()
  storeGiftAccess({ token: 't1', documentId: ARTICLE, expiresAt: FUTURE })

  const { rerender } = renderHook((props) => useGiftVisitTracking(props), {
    initialProps: { ...defaults, giftVisit, ready: false },
  })
  expect(trackGift).not.toHaveBeenCalled()

  rerender({ ...defaults, giftVisit, ready: true, isMember: true })
  expect(trackGift).toHaveBeenCalledWith({
    action: 'openedWithAccess',
    reason: 'member',
  })
})

test('waits until the article is known', () => {
  const giftVisit = validVisit()
  const { rerender } = renderHook((props) => useGiftVisitTracking(props), {
    initialProps: { ...defaults, giftVisit, documentId: null },
  })
  expect(trackGift).not.toHaveBeenCalled()

  rerender({ ...defaults, giftVisit })
  expect(trackGift).toHaveBeenCalledTimes(1)
})

test('invalid links are counted on every visit', () => {
  const giftVisit: GiftVisit = {
    token: 'bad',
    verification: { status: 'invalid' },
  }

  renderHook(() => useGiftVisitTracking({ ...defaults, giftVisit }))
  renderHook(() => useGiftVisitTracking({ ...defaults, giftVisit }))

  expect(trackGift).toHaveBeenCalledTimes(2)
  expect(trackGift).toHaveBeenCalledWith({
    action: 'invalid',
    reason: 'signature',
  })
})

test('a link already counted in this browser sends nothing', () => {
  storeGiftAccess({ token: 't1', documentId: ARTICLE, expiresAt: FUTURE })
  markGiftVisitTracked(ARTICLE, 't1')

  renderHook(() =>
    useGiftVisitTracking({ ...defaults, giftVisit: validVisit() }),
  )

  expect(trackGift).not.toHaveBeenCalled()
})
