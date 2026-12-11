import { prefetchDiscussions } from './prefetch-discussions'

// The generated gql module is gitignored (absent until codegen ran), so mock
// it virtually by the path the #graphql alias resolves to.
jest.mock(
  '../../../../../graphql/republik-api/__generated__/gql/graphql',
  () => ({
    DiscussionsByIdsDocument: 'DiscussionsByIds',
    DiscussionByIdDocument: 'DiscussionById',
  }),
  { virtual: true },
)
jest.mock('@/lib/errors/reportError', () => ({ reportError: jest.fn() }), {
  virtual: true,
})

const makeClient = (impl = () => Promise.resolve({ data: {} })) => ({
  query: jest.fn(impl),
  writeQuery: jest.fn(),
})

describe('prefetchDiscussions', () => {
  it('fetches all unique article discussion ids in a single query', async () => {
    const client = makeClient()

    await prefetchDiscussions(client, [
      { kind: 'Document', discussionId: 'd1' },
      { kind: 'Document', discussionId: 'd2' },
      { kind: 'Document', discussionId: 'd1' },
      { kind: 'Document' },
    ])

    expect(client.query).toHaveBeenCalledTimes(1)
    expect(client.query.mock.calls[0][0].variables).toEqual({
      ids: ['d1', 'd2'],
    })
  })

  it('ignores users and comments', async () => {
    const client = makeClient()

    await prefetchDiscussions(client, [
      { kind: 'Comment', discussionId: 'd1' },
      { kind: 'User', id: 'u1' },
    ])

    expect(client.query).not.toHaveBeenCalled()
  })

  it('swallows request errors so results still render', async () => {
    const client = makeClient(() => Promise.reject(new Error('boom')))

    await expect(
      prefetchDiscussions(client, [{ kind: 'Document', discussionId: 'd1' }]),
    ).resolves.toBeUndefined()
  })

  it('caches ids the API returned no discussion for as null', async () => {
    const client = makeClient(() =>
      Promise.resolve({
        data: { discussionsByIds: [{ id: 'd1' }, null] },
      }),
    )

    await prefetchDiscussions(client, [
      { kind: 'Document', discussionId: 'd1' },
      { kind: 'Document', discussionId: 'd2' },
    ])

    expect(client.writeQuery).toHaveBeenCalledTimes(1)
    expect(client.writeQuery.mock.calls[0][0]).toEqual({
      query: 'DiscussionById',
      variables: { id: 'd2' },
      data: { discussion: null },
    })
  })
})
