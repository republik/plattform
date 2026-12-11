import { prefetchUserData } from './prefetch-user-data'

jest.mock(
  '../../../../../graphql/republik-api/__generated__/gql/graphql',
  () => ({
    ArticleBookmarkDocument: 'ArticleBookmark',
    UserDocumentProgressDocument: 'UserDocumentProgress',
    SearchResultUserDataDocument: 'SearchResultUserData',
  }),
  { virtual: true },
)
jest.mock('@/lib/errors/reportError', () => ({ reportError: jest.fn() }), {
  virtual: true,
})

const makeClient = (result) => ({
  query: jest.fn(() =>
    result instanceof Error ? Promise.reject(result) : Promise.resolve(result),
  ),
  writeQuery: jest.fn(),
})

const writesFor = (client, query) =>
  client.writeQuery.mock.calls
    .map(([arg]) => arg)
    .filter((arg) => arg.query === query)

const nodes = [
  { kind: 'Document', id: 'a1' },
  { kind: 'Document', id: 'a2' },
  { kind: 'Document', id: 'a1' },
  { kind: 'User', id: 'u1' },
]

describe('prefetchUserData', () => {
  const both = (bookmarks, progress) => ({
    data: {
      userCollectionItemsByIds: bookmarks,
      userDocumentProgressByIds: progress,
    },
  })

  it('fetches bookmarks and progress for the unique articles in ONE request, using collections ids', async () => {
    const client = makeClient(both([null, null], [null, null]))

    await prefetchUserData(client, nodes)

    expect(client.query).toHaveBeenCalledTimes(1)
    expect(client.query.mock.calls[0][0]).toMatchObject({
      query: 'SearchResultUserData',
      variables: { documentIds: ['sanity:a1', 'sanity:a2'] },
    })
  })

  it('writes each result under its own single-item query, in order, null where missing', async () => {
    const bookmark = { __typename: 'CollectionItemRef', id: 'b1', createdAt: 'x' }
    const progress = { __typename: 'DocumentProgressRef', id: 'p2', percentage: 0.5 }
    const client = makeClient(both([bookmark, null], [null, progress]))

    await prefetchUserData(client, nodes)

    expect(writesFor(client, 'ArticleBookmark')).toEqual([
      {
        query: 'ArticleBookmark',
        variables: { documentId: 'sanity:a1' },
        data: { userCollectionItem: bookmark },
      },
      {
        query: 'ArticleBookmark',
        variables: { documentId: 'sanity:a2' },
        data: { userCollectionItem: null },
      },
    ])
    expect(
      writesFor(client, 'UserDocumentProgress').map((w) => [
        w.variables.documentId,
        w.data.userDocumentProgress,
      ]),
    ).toEqual([
      ['sanity:a1', null],
      ['sanity:a2', progress],
    ])
  })

  it('does nothing without article results', async () => {
    const client = makeClient(both([], []))
    await prefetchUserData(client, [{ kind: 'User', id: 'u1' }])
    expect(client.query).not.toHaveBeenCalled()
  })

  it('does not cache a field that errored as "none", but keeps the other', async () => {
    const client = makeClient({
      data: { userCollectionItemsByIds: null, userDocumentProgressByIds: [null, null] },
      errors: [{ message: 'boom', path: ['userCollectionItemsByIds'] }],
    })

    await prefetchUserData(client, nodes)

    expect(writesFor(client, 'ArticleBookmark')).toHaveLength(0)
    expect(writesFor(client, 'UserDocumentProgress')).toHaveLength(2)
  })

  it('swallows a failed request', async () => {
    const client = makeClient(new Error('network'))

    await expect(prefetchUserData(client, nodes)).resolves.toBeUndefined()
    expect(client.writeQuery).not.toHaveBeenCalled()
  })
})
