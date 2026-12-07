import { GraphqlContext } from '@orbiting/backend-modules-types'
import { SubscriptionUpgradeRepo } from '../../lib/database/SubscriptionUpgradeRepo'

export = {
  async upgrade(membership: { id: string }, _args: never, ctx: GraphqlContext) {
    return new SubscriptionUpgradeRepo(ctx.pgdb)
      .getUnresolvedSubscriptionUpgrades({ membership_id: membership.id })
      .then((u) => u[0])
  },
}
