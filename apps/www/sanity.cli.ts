import { defineCliConfig } from '@sanity/cli'

const schemaPath =
  process.env.SANITY_SCHEMA_JSON ?? '../../../studio/schema.json'

export default defineCliConfig({
  // ...rest of config
  typegen: {
    // only scan the GROQ query files, so watch mode doesn't regenerate on every save
    path: './src/app/*/groq/**/*.{ts,tsx}',
    schema: schemaPath, // path to your schema file, generated with 'sanity schema extract' command
    generates: './src/sanity.types.ts', // path to the output file for generated type definitions
    overloadClientMethods: true, // set to false to disable automatic overloading the sanity client
  },
})
