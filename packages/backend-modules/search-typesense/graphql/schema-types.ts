export = `
type SearchApiKey {
  # Scoped to the articles/comments/users collections, with no document
  # filter baked in -- just a short expiry (see lib/scopedKey.ts). Usable
  # directly against Typesense's search endpoint.
  key: String!
  expiresAt: DateTime!
  # Which collections the key may search (articles, users, comments). A
  # multi_search that includes any other collection is rejected as a whole
  # with 401, so clients must only query these.
  collections: [String!]!
}
`
