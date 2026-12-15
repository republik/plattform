const { ApolloServer } = require('@apollo/server')
const {
  ApolloServerPluginDrainHttpServer,
} = require('@apollo/server/plugin/drainHttpServer')
const {
  ApolloServerPluginLandingPageProductionDefault,
} = require('@apollo/server/plugin/landingPage/default')
const { expressMiddleware } = require('@as-integrations/express4')
const express = require('express')
const { makeExecutableSchema } = require('@graphql-tools/schema')
const { logger: baseLogger } = require('@orbiting/backend-modules-logger')

const { gqlProtection } = require('./gqlProtection')
const { NODE_ENV } = process.env

const documentApiKeyScheme = 'DocumentApiKey'

module.exports = async (
  server,
  httpServer,
  pgdb,
  graphqlSchema,
  createGraphqlContext = (identity) => identity,
) => {
  const executableSchema = makeExecutableSchema({
    ...graphqlSchema,
    resolverValidationOptions: {
      requireResolversForResolveType: false,
    },
  })

  const createContext = ({ scope = undefined, user, req, ...rest } = {}) => {
    const authorization = req?.get('Authorization')
    const documentApiKey = authorization?.startsWith(documentApiKeyScheme)
      ? authorization.slice(documentApiKeyScheme.length + 1)
      : null

    const logger =
      req?.log || baseLogger.child({}, { msgPrefix: `[${scope}] ` })

    logger.setBindings({
      contextScope: scope,
      userId: user?.id || 'unknown user',
    })

    const context = createGraphqlContext({
      ...rest,
      req,
      scope,
      documentApiKey,
      logger,
      user: global && global.testUser !== undefined ? global.testUser : user,
    })
    // prime User dataloader with me
    if (
      context.user &&
      context.user.id && // global.testUser has no id
      context.loaders &&
      context.loaders.User
    ) {
      context.loaders.User.byId.prime(context.user.id, context.user)
    }
    return context
  }

  const apolloServer = new ApolloServer({
    schema: executableSchema,
    cache: 'bounded',
    introspection: true,
    playground: false, // see ./graphiql.js
    tracing: NODE_ENV === 'development',
    plugins: [
      ...gqlProtection.plugins,
      ApolloServerPluginLandingPageProductionDefault({
        footer: false,
      }),
      // https://www.apollographql.com/docs/apollo-server/api/plugin/drain-http-server
      ApolloServerPluginDrainHttpServer({ httpServer }),
      {
        async requestDidStart() {
          return {
            async didEncounterErrors({
              contextValue: context,
              request,
              errors,
            }) {
              if (context.logger.isLevelEnabled('debug')) {
                context.logger.error(
                  {
                    graphqlRequest: {
                      query: request.query,
                      variables: request.variables,
                      errors: errors,
                    },
                  },
                  `GraphQL error for operation '${request.operationName}'`,
                )
              } else {
                context.logger.error(
                  {
                    graphqlRequest: {
                      errors: errors,
                    },
                  },
                  `GraphQL error for operation '${request.operationName}'`,
                )
              }
            },
          }
        },
      },
    ],
    validationRules: [...gqlProtection.validationRules],
  })

  await apolloServer.start()
  server.use(
    '/graphql',
    express.json({
      limit: '128mb',
    }),
    expressMiddleware(apolloServer, {
      context: async ({ req, res }) => {
        return createContext({ user: req.user, req, res, scope: 'request' })
      },
    }),
  )
}
