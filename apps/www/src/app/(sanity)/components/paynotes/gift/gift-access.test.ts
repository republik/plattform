import {
  classifyGiftVisit,
  getGiftAccess,
  isGiftVisitTracked,
  markGiftVisitTracked,
  storeGiftAccess,
} from './gift-access'

const NOW = new Date('2026-12-14T12:00:00Z')
const FUTURE = '2026-12-28T12:00:00.000Z'
const PAST = '2026-12-01T12:00:00.000Z'

const ARTICLE = 'sanity:article-a'
const OTHER_ARTICLE = 'sanity:article-b'

function valid(documentId = ARTICLE, expiresAt = FUTURE) {
  return { status: 'valid' as const, documentId, expiresAt }
}

beforeEach(() => {
  localStorage.clear()
})

describe('classifyGiftVisit', () => {
  test('a valid link without other access is a redemption', () => {
    expect(
      classifyGiftVisit({
        verification: valid(),
        documentId: ARTICLE,
        existingAccess: null,
        alreadyTracked: false,
        now: NOW,
      }),
    ).toEqual({ action: 'redeemed' })
  })

  test('a link that was already counted in this browser is not counted again', () => {
    expect(
      classifyGiftVisit({
        verification: valid(),
        documentId: ARTICLE,
        existingAccess: null,
        alreadyTracked: true,
        now: NOW,
      }),
    ).toBeNull()
  })

  test.each(['member', 'allowlist', 'open'] as const)(
    'a valid link opened with existing access (%s) is counted separately',
    (reason) => {
      expect(
        classifyGiftVisit({
          verification: valid(),
          documentId: ARTICLE,
          existingAccess: reason,
          alreadyTracked: false,
          now: NOW,
        }),
      ).toEqual({ action: 'openedWithAccess', reason })
    },
  )

  test('opened with existing access is also counted once per browser', () => {
    expect(
      classifyGiftVisit({
        verification: valid(),
        documentId: ARTICLE,
        existingAccess: 'member',
        alreadyTracked: true,
        now: NOW,
      }),
    ).toBeNull()
  })

  test('a token that fails the signature check is invalid', () => {
    expect(
      classifyGiftVisit({
        verification: { status: 'invalid' },
        documentId: ARTICLE,
        existingAccess: null,
        alreadyTracked: false,
        now: NOW,
      }),
    ).toEqual({ action: 'invalid', reason: 'signature' })
  })

  test('a valid token for another article is invalid', () => {
    expect(
      classifyGiftVisit({
        verification: valid(OTHER_ARTICLE),
        documentId: ARTICLE,
        existingAccess: null,
        alreadyTracked: false,
        now: NOW,
      }),
    ).toEqual({ action: 'invalid', reason: 'otherArticle' })
  })

  test('an expired token is left to the expired message', () => {
    expect(
      classifyGiftVisit({
        verification: valid(ARTICLE, PAST),
        documentId: ARTICLE,
        existingAccess: null,
        alreadyTracked: false,
        now: NOW,
      }),
    ).toBeNull()
  })

  test('a failed check (network error) is not counted', () => {
    expect(
      classifyGiftVisit({
        verification: { status: 'error' },
        documentId: ARTICLE,
        existingAccess: null,
        alreadyTracked: false,
        now: NOW,
      }),
    ).toBeNull()
  })
})

describe('tracked flag in the gift store', () => {
  test('marking a visit as tracked is remembered for that token', () => {
    storeGiftAccess({ token: 't1', documentId: ARTICLE, expiresAt: FUTURE })
    expect(isGiftVisitTracked(ARTICLE, 't1')).toBe(false)

    markGiftVisitTracked(ARTICLE, 't1')

    expect(isGiftVisitTracked(ARTICLE, 't1')).toBe(true)
  })

  test('storing the same token again (reload) keeps the flag', () => {
    storeGiftAccess({ token: 't1', documentId: ARTICLE, expiresAt: FUTURE })
    markGiftVisitTracked(ARTICLE, 't1')

    storeGiftAccess({ token: 't1', documentId: ARTICLE, expiresAt: FUTURE })

    expect(isGiftVisitTracked(ARTICLE, 't1')).toBe(true)
  })

  test('storing a different token for the same article clears the flag', () => {
    storeGiftAccess({ token: 't1', documentId: ARTICLE, expiresAt: FUTURE })
    markGiftVisitTracked(ARTICLE, 't1')

    storeGiftAccess({ token: 't2', documentId: ARTICLE, expiresAt: FUTURE })

    expect(isGiftVisitTracked(ARTICLE, 't2')).toBe(false)
    expect(getGiftAccess(ARTICLE)?.token).toBe('t2')
  })

  test('an entry stored before the flag existed counts as not tracked', () => {
    localStorage.setItem(
      'republik-gift-access',
      JSON.stringify({
        [ARTICLE]: { token: 't1', documentId: ARTICLE, expiresAt: FUTURE },
      }),
    )

    expect(isGiftVisitTracked(ARTICLE, 't1')).toBe(false)
  })

  test('the flag belongs to the token, not just the article', () => {
    storeGiftAccess({ token: 't1', documentId: ARTICLE, expiresAt: FUTURE })
    markGiftVisitTracked(ARTICLE, 't1')

    expect(isGiftVisitTracked(ARTICLE, 'other-token')).toBe(false)
  })

  test('a failing storage does not throw', () => {
    const spy = jest
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new Error('QuotaExceededError')
      })
    try {
      expect(() =>
        storeGiftAccess({
          token: 't1',
          documentId: ARTICLE,
          expiresAt: FUTURE,
        }),
      ).not.toThrow()
      expect(() => markGiftVisitTracked(ARTICLE, 't1')).not.toThrow()
    } finally {
      spy.mockRestore()
    }
  })
})
