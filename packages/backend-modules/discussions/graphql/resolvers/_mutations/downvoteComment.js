const voteComment = require('../../../lib/voteComment')

module.exports = async (_, args, { pgdb, user, t, loaders }) => {
  const { id } = args
  const vote = -1
  return voteComment(id, vote, pgdb, user, t, loaders)
}
