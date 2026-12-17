'use client'

import { ApolloLink, HttpLink } from '@apollo/client'
import {
  ApolloNextAppProvider,
  InMemoryCache,
  ApolloClient,
  SSRMultipartLink,
} from '@apollo/client-integration-nextjs'

function makeClient() {
  const httpLink = new HttpLink({
    uri:
      typeof window === 'undefined'
        ? process.env.NEXT_PUBLIC_API_URL
        : '/graphql',
    credentials: 'include',
  })

  return new ApolloClient({
    cache: new InMemoryCache({
      typePolicies: {
        Query: {
          fields: {
            // Resolve discussion(id) from an already-cached Discussion (e.g.
            // loaded in bulk via discussionsByIds) instead of re-fetching it.
            // Lookups by path have no id and still go to the network.
            discussion: {
              read(existing, { args, toReference }) {
                // null is a cached "no such discussion" -- don't re-fetch it
                if (existing !== undefined) return existing
                return args?.id
                  ? toReference({ __typename: 'Discussion', id: args.id })
                  : undefined
              },
            },
          },
        },
      },
    }),
    link:
      typeof window === 'undefined'
        ? ApolloLink.from([
            new SSRMultipartLink({
              stripDefer: true,
            }),
            httpLink,
          ])
        : httpLink,
  })
}

export function ApolloWrapper({ children }: React.PropsWithChildren) {
  return (
    <ApolloNextAppProvider makeClient={makeClient}>
      {children}
    </ApolloNextAppProvider>
  )
}
