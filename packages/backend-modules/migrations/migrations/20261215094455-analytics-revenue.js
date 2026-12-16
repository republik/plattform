const run = require('../run.js')

const dir = 'packages/backend-modules/analytics/migrations/sql'
const file = '20261215094455-analytics-revenue'

exports.up = (db) =>
  run(db, dir, `${file}-up.sql`)

exports.down = (db) =>
  run(db, dir, `${file}-down.sql`)
