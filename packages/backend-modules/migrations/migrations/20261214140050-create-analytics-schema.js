const run = require('../run.js')

const dir = 'packages/backend-modules/analytics/migrations/sql'
const file = '20261214140050-create-analytics-schema'

exports.up = (db) =>
  run(db, dir, `${file}-up.sql`)

exports.down = (db) =>
  run(db, dir, `${file}-down.sql`)
