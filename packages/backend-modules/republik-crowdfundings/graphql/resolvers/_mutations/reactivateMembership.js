const { Roles } = require('@orbiting/backend-modules-auth')
const { sendMailTemplate } = require('@orbiting/backend-modules-mail')
const { formatPriceChf } = require('@orbiting/backend-modules-formats')
const slack = require('@orbiting/backend-modules-republik/lib/slack')

const { throwError } = require('../../../lib/payments/stripe/Errors')
const createCache = require('../../../lib/cache')
const createSubscription = require('../../../lib/payments/stripe/createSubscription')
const getSubscription = require('../../../lib/payments/stripe/getSubscription')
const getClients = require('../../../lib/payments/stripe/clients')
const reactivateSubscription = require('../../../lib/payments/stripe/reactivateSubscription')
const { hasPendingUpgrade } = require('../../../lib/pendingUpgrade')

module.exports = async (_, args, context) => {
  const {
    pgdb,
    user: me,
    t,
    mail: { enforceSubscriptions },
  } = context
  const now = new Date()
  const { id: membershipId } = args
  let upgradePendingError

  const transaction = await pgdb.transactionBegin()
  try {
    const membership = await transaction
      .query(
        `
      SELECT
        m.*
      FROM
        memberships m
      WHERE
        id = :membershipId
      FOR UPDATE
    `,
        {
          membershipId,
        },
      )
      .then((result) => result[0])
    if (!membership) {
      throw new Error(t('api/membership/404'))
    }

    const user = await transaction.public.users.findOne({
      id: membership.userId,
    })
    Roles.ensureUserIsMeOrInRoles(user, me, ['supporter'])

    if (await hasPendingUpgrade(membershipId, transaction)) {
      upgradePendingError = new Error(
        t('api/membership/reactivate/upgradePending'),
      )
      throw upgradePendingError
    }

    const activeMembership = await transaction.public.memberships.findFirst({
      'id !=': membershipId,
      userId: user.id,
      active: true,
    })
    if (activeMembership) {
      throw new Error(t('api/membership/reactivate/otherActive'))
    }

    const membershipType = await transaction.public.membershipTypes.findOne({
      id: membership.membershipTypeId,
    })

    let newMembership
    if (membershipType.name === 'MONTHLY_ABO') {
      if (!membership.subscriptionId) {
        throw new Error(t('api/membership/pleaseWait'))
      }

      const subscription = await getSubscription({
        id: membership.subscriptionId,
        companyId: membershipType.companyId,
        pgdb: transaction,
      })

      let newSubscription
      if (subscription.status === 'active') {
        newSubscription = await reactivateSubscription({
          id: membership.subscriptionId,
          item_id: subscription.items.data[0].id,
          companyId: membershipType.companyId,
          pgdb: transaction,
        })
      } else {
        // Use the current price behind the lookup key (e.g. MONTHLY_ABO → 24.–
        // after the 2027 price change). The plan/price ID MONTHLY_ABO is the
        // old 22.– price and stays that way.
        const { stripe } = (await getClients(transaction)).accountForCompanyId(
          membershipType.companyId,
        )
        const { data: currentPrices } = await stripe.prices.list({
          lookup_keys: [membershipType.name],
          active: true,
          limit: 1,
        })

        newSubscription = await createSubscription({
          plan: membershipType.name,
          price: currentPrices[0]?.id,
          userId: membership.userId,
          companyId: membershipType.companyId,
          metadata: {
            pledgeId: membership.pledgeId,
            membershipId,
          },
          errIfIncomplete: true,
          pgdb: transaction,
        })

        // this could go to the webhookHandler if we would not preactivate
        // the membership below
        try {
          // monthly amount of the new subscription (price change 2027: not hardcoded)
          const amount =
            newSubscription?.items?.data?.[0]?.price?.unit_amount ??
            newSubscription?.plan?.amount
          await sendMailTemplate(
            {
              to: user.email,
              subject: t('api/email/subscription/reactivated/subject'),
              templateName: 'subscription_reactivate',
              globalMergeVars: [
                {
                  name: 'NAME',
                  content: [user.firstName, user.lastName]
                    .filter(Boolean)
                    .join(' '),
                },
                {
                  name: 'subscription_price',
                  content: amount ? formatPriceChf(amount / 100) : '',
                },
              ],
            },
            context,
          )
        } catch (e2) {
          console.warn(e2)
        }
      }

      // don't wait for stripe's webhook
      newMembership = await transaction.public.memberships.updateAndGetOne(
        {
          id: membershipId,
        },
        {
          active: true,
          renew: true,
          subscriptionId: newSubscription.id,
          updatedAt: now,
        },
      )
    } else if (
      ['ABO', 'ABO_GIVE_MONTHS', 'BENEFACTOR_ABO', 'YEARLY_ABO'].includes(
        membershipType.name,
      )
    ) {
      if (membership.renew) {
        console.info('reactivateMembership: membership is already renew===true')
        await transaction.transactionCommit()
        return membership
      }

      if (!membership.active) {
        console.error(`reactivateMembership: unable to reactivate membership`)
        throw new Error(t('api/unexpected'))
      }

      newMembership = await transaction.public.memberships.updateAndGetOne(
        {
          id: membershipId,
        },
        {
          renew: true,
          updatedAt: now,
        },
      )
    } else {
      console.error(
        `reactivateMembership: membershipType "${membershipType.name}" not supported`,
      )
      throw new Error(t('api/unexpected'))
    }

    await transaction.transactionCommit()

    await enforceSubscriptions({ pgdb, userId: membership.userId })

    await slack.publishMembership(
      user,
      me,
      membershipType.name,
      'reactivateMembership',
    )

    const cache = createCache({ prefix: `User:${user.id}` }, context)
    cache.invalidate()

    return newMembership
  } catch (e) {
    await transaction.transactionRollback()
    // throwError would replace the message
    if (e === upgradePendingError) {
      throw e
    }
    throwError(e, { membershipId, t, kind: 'reactivateMembership' })
  }
}
