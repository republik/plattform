import { verifyGiftToken } from './use-gift-access'

const fetchMock = jest.fn()

beforeEach(() => {
  fetchMock.mockReset()
  global.fetch = fetchMock
})

function respond(status: number, body: unknown = null) {
  fetchMock.mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  })
}

describe('verifyGiftToken', () => {
  test('a signed token is valid', async () => {
    respond(200, { documentId: 'doc', expiresAt: '2099-01-01T00:00:00Z' })
    expect(await verifyGiftToken('t')).toEqual({
      status: 'valid',
      documentId: 'doc',
      expiresAt: '2099-01-01T00:00:00Z',
    })
  })

  test('404 means a token we did not sign', async () => {
    respond(404)
    expect(await verifyGiftToken('t')).toEqual({ status: 'invalid' })
  })

  test('a server error is not taken for a bad token', async () => {
    respond(500)
    expect(await verifyGiftToken('t')).toEqual({ status: 'error' })
  })

  test('a network failure is not taken for a bad token', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    expect(await verifyGiftToken('t')).toEqual({ status: 'error' })
  })
})
