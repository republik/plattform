const _ = { get: require('lodash/get') }

const { sendMailTemplate } = require('@orbiting/backend-modules-mail')

const { enforceSubscriptions } = require('../../../Mail')
const activateMembership = require('../../../activateMembership')
const { forUpdate } = require('../../Pledge')
const electDormantMembership = require('../../../electDormantMembership')
const { UPGRADE_REF_METADATA_KEY } = require('../../../pendingUpgrade')

const DEV = process.env.NODE_ENV ? process.env.NODE_ENV !== 'production' : true

module.exports = {
  eventTypes: [
    'customer.subscription.updated',
    'customer.subscription.deleted',
  ],
  handle: async (event, pgdb, t) => {
    const subscription = event.data.object
    const pledgeId = subscription.metadata.pledgeId
    // ended because the user upgraded to a new subscription (payments module):
    // no ended mail, mailchimp is synced when the new subscription is created
    const endedByUpgrade =
      subscription.status === 'canceled' &&
      !!subscription.metadata[UPGRADE_REF_METADATA_KEY]

    if (!pledgeId) {
      // new subscriptions do not contain a pledge id skip this event handler
      return 204
    }

    return forUpdate({
      pledgeId,
      pgdb,
      fn: async ({ pledge, transaction }) => {
        if (!pledge) {
          if (!DEV) {
            console.error(`${event.type} pledge not found for id: ${pledgeId}`)
          }
          return 503
        }

        const existingMembership =
          await transaction.public.memberships.findFirst({
            pledgeId,
          })

        if (existingMembership?.migratedAt) {
          console.info(
            `customerSubscription: membership ${existingMembership.id} already migrated, skipping legacy update`,
          )
          return 200
        }

        if (subscription.cancel_at_period_end) {
          await transaction.public.memberships.update(
            {
              pledgeId,
            },
            {
              renew: false,
              updatedAt: new Date(),
            },
          )
        } else if (subscription.status !== 'canceled') {
          await transaction.public.memberships.update(
            {
              pledgeId,
            },
            {
              renew: true,
              updatedAt: new Date(),
            },
          )
        }

        // Possible values are trialing, active, past_due, canceled, or unpaid
        // https://stripe.com/docs/api/node#subscription_object
        if (subscription.status === 'canceled' && existingMembership) {
          await transaction.public.memberships.update(
            {
              pledgeId,
            },
            {
              active: false,
              renew: false,
              updatedAt: new Date(),
            },
          )

          const user = await transaction.public.users.findOne({
            id: pledge.userId,
          })

          const changeoverMembership = await electDormantMembership(
            user,
            transaction,
          )

          if (changeoverMembership) {
            await activateMembership(changeoverMembership, user, t, transaction)
          } else if (
            existingMembership.active &&
            !changeoverMembership &&
            !endedByUpgrade
          ) {
            await sendMailTemplate(
              {
                to: user.email,
                subject: t('api/email/subscription/deactivated/subject'),
                templateName: 'subscription_end',
                globalMergeVars: [
                  {
                    name: 'name',
                    content: [user.firstName, user.lastName]
                      .filter(Boolean)
                      .join(' '),
                  },
                  /**
                   * `is_automatic_overdue_cancel` should be true, if a a subscription is deleted past
                   * due and event was fired automatic (not via API).
                   */
                  {
                    name: 'is_automatic_overdue_cancel',
                    content:
                      !!existingMembership.renew &&
                      !!_.get(event, 'data.object.cancel_at_period_end') &&
                      !_.get(event, 'data.request.id'),
                  },
                ],
              },
              { pgdb },
            )
          }
        }

        if (!endedByUpgrade) {
          await enforceSubscriptions({ pgdb, userId: pledge.userId })
        }

        return 200
      },
    })
  },
}
