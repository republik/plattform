export = `
schema {
  query: queries
}

type queries {
  # Mints a short-lived Typesense scoped search key for the calling client to
  # query Typesense directly (no data returned through this API itself).
  # The key restricts WHICH COLLECTIONS the caller may search and carries no
  # document filter. Public callers get articles + users only; members and
  # admins also get comments. Only public user profiles are indexed at all.
  searchApiKey: SearchApiKey!
}
`
