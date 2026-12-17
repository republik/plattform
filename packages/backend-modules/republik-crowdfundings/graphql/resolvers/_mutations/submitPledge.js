const validator = require('validator')
const { minTotal, regularTotal } = require('../../../lib/Pledge')
const {
  resolvePackages,
  getCustomOptions,
} = require('../../../lib/CustomPackages')
const debug = require('debug')('crowdfundings:pledge')
const {
  Consents: { ensureAllRequiredConsents, saveConsents },
  AccessToken: { getUserByAccessToken, ensureCanPledgePackage },
} = require('@orbiting/backend-modules-auth')
const {
  insertAddress,
  upsertAddress,
} = require('@orbiting/backend-modules-republik/lib/address')

module.exports = async (_, args, context) => {
  const { pgdb, req, t } = context
  const transaction = await pgdb.transactionBegin()
  try {
    const { pledge, consents } = args
    debug('submitPledge %O', pledge)

    const pledgeOptions = pledge.options.filter(
      (o) => o.amount > 0 && o.templateId,
    )

    // Check if there are any options left viable to process
    if (pledgeOptions.length === 0) {
      context.logger.error(
        {
          args,
          options: pledge.options,
        },
        'at least one option required w/ amount > 0',
      )
      throw new Error(t('api/pledge/empty'))
    }

    // load original of chosen packageOptions
    const packageOptions = await transaction.public.packageOptions.find({
      id: pledgeOptions.map((plo) => plo.templateId),
    })

    if (packageOptions.length === 0) {
      context.logger.error({ args }, 'no matching packageOptions found')
      throw new Error(t('api/unexpected'))
    }

    const rewardIds = packageOptions.map((option) => option.rewardId)
    const rewards =
      rewardIds.length > 0
        ? await pgdb.public.rewards.find({
            id: rewardIds,
          })
        : []

    const goodies =
      rewards.length > 0
        ? await pgdb.public.goodies.find({
            rewardId: rewards.map((reward) => reward.id),
          })
        : []

    const membershipTypes =
      rewards.length > 0
        ? await pgdb.public.membershipTypes.find({
            rewardId: rewards.map((reward) => reward.id),
          })
        : []

    rewards.forEach((reward, index, rewards) => {
      const goodie = goodies.find((g) => g.rewardId === reward.id)
      const membershipType = membershipTypes.find(
        (m) => m.rewardId === reward.id,
      )

      rewards[index] = Object.assign({}, reward, membershipType, goodie)
    })

    packageOptions.forEach((packageOption, index, packageOptions) => {
      packageOptions[index].reward = rewards.find(
        (reward) => packageOption.rewardId === reward.rewardId,
      )
    })

    const packageId = packageOptions[0].packageId
    const pkg = await pgdb.public.packages.findOne({ id: packageId })

    if (!pkg) {
      context.logger.error({ args, packageId }, 'package not found')
      throw new Error(t('api/unexpected'))
    }

    // wrong tokens are just ignored
    const accessTokenUser =
      pledge.accessToken &&
      (await getUserByAccessToken(pledge.accessToken, context))

    if (accessTokenUser) {
      ensureCanPledgePackage(accessTokenUser, pkg.name)
    }

    const resolvedPackage = (
      await resolvePackages({
        packages: [pkg],
        pledger: accessTokenUser || req.user,
        pgdb: transaction,
      })
    ).shift()

    const customOptions =
      resolvedPackage.custom && (await getCustomOptions(resolvedPackage))
    const resolvedOptions = customOptions ? customOptions.options : []
    const keptOption = (plo) =>
      plo.membershipId &&
      resolvedOptions.find(
        (option) =>
          option.keepPrice2027 &&
          option.templateId === plo.templateId &&
          option.membership?.id === plo.membershipId,
      )

    // check if packageOptions are all from the same package
    // check if minAmount <= amount <= maxAmount
    // we don't check the pledgeOption price here, because the frontend always
    // sends whats in the templating packageOption, so we always copy the price
    // into the pledgeOption (for record keeping)
    pledgeOptions.forEach((plo) => {
      // Mutually exclusive membership options: Can only be requested once
      // within all options.
      if (
        plo.membershipId &&
        pledgeOptions.filter(
          (o) => o.membershipId === plo.membershipId && o.amount > 0,
        ).length > 1
      ) {
        context.logger.error(
          {
            args,
            plo,
          },
          'options w/ membershipIds must be mutually exclusive!',
        )
        throw new Error(t('api/unexpected'))
      }

      // Check if passed options are valid custom package options.
      if (
        plo.membershipId &&
        !resolvedOptions.find(
          (option) =>
            option.templateId === plo.templateId &&
            option.membership.id === plo.membershipId,
        )
      ) {
        context.logger.error(
          { args, plo },
          'options must be valid combination of templateId and membershipId',
        )
        throw new Error(t('api/unexpected'))
      }

      const pko = packageOptions.find((pko) => pko.id === plo.templateId)

      if (packageId !== pko.packageId) {
        context.logger.error(
          { args, plo, pko },
          'options must all be part of the same package!',
        )
        throw new Error(t('api/unexpected'))
      }

      if (pko.disabledAt && pko.disabledAt <= new Date()) {
        context.logger.error(
          { args, plo, pko, disabledAt: pko.disabledAt.toISOString() },
          `option must be enabled`,
        )
        throw new Error(t('api/unexpected'))
      }

      if (!(pko.minAmount <= plo.amount && plo.amount <= pko.maxAmount)) {
        context.logger.error(
          { args, pko, plo, templateId: plo.templateId },
          `amount in option out of range`,
        )
        throw new Error(t('api/unexpected'))
      }

      // price change 2027: opt-out members keep 240.– (CustomPackages evaluate)
      const kept = keptOption(plo)
      if (!pko.userPrice && plo.price !== (kept ? kept.price : pko.price)) {
        context.logger.error(
          { args, pko, plo, templateId: plo.templateId },
          `price in option template is invalid`,
        )
        throw new Error(t('api/unexpected'))
      }

      if (
        pko.reward &&
        pko.reward.rewardType === 'MembershipType' &&
        (pko.reward.maxPeriods - pko.reward.minPeriods > 0 || plo.periods)
      ) {
        if (!plo.periods) {
          context.logger.error(
            { args, pko, plo, templateId: plo.templateId },
            `periods in option template is missing`,
          )
          throw new Error(t('api/unexpected'))
        }

        if (
          plo.periods > pko.reward.maxPeriods ||
          plo.periods < pko.reward.minPeriods
        ) {
          context.logger.error(
            { args, pko, plo, templateId: plo.templateId },
            `periods in option template out of range`,
          )
          throw new Error(t('api/unexpected'))
        }
      }
    })

    // check if crowdfunding is still open
    const crowdfunding = await pgdb.public.crowdfundings.findOne({
      id: pkg.crowdfundingId,
    })
    const now = new Date()
    const gracefulEnd = new Date(
      crowdfunding.endDate.getTime() + 20 * 60 * 1000,
    )
    if (gracefulEnd < now) {
      context.logger.error({ args }, 'crowdfunding already closed')
      throw new Error(t('api/crowdfunding/tooLate'))
    }

    // check total (kept 240.–: regular total stays 260.– → donation −20.–,
    // the item is stored at 260.– below)
    const pledgeMinTotal =
      minTotal(pledgeOptions, packageOptions) -
      pledgeOptions.reduce((sum, plo) => {
        const pko = packageOptions.find((pko) => pko.id === plo.templateId)
        const kept = keptOption(plo)
        if (!kept || pko.userPrice) return sum
        const periods =
          plo.periods || (pko.reward && pko.reward.defaultPeriods) || 1
        return sum + (pko.price - kept.price) * periods * plo.amount
      }, 0)
    if (pledge.total < pledgeMinTotal) {
      context.logger.error(
        { args, pledgeMinTotal, pledgeTotal: pledge.total },
        `pledge.total must be >= pledgeMinTotal`,
      )
      throw new Error(t('api/unexpected'))
    }

    // calculate donation
    const pledgeRegularTotal = regularTotal(pledgeOptions, packageOptions)
    const donation = pledge.total - pledgeRegularTotal

    // email address check if pledge.user is provided
    if (pledge.user && !validator.isEmail(pledge.user.email)) {
      context.logger.error({ args }, 'pledge.user.email is invalid.')
      throw new Error(t('api/email/invalid'))
    }

    // check user
    let user = null
    if (req.user) {
      // user logged in
      if (
        (pledge.user && req.user.email !== pledge.user.email) ||
        (accessTokenUser && req.user.email !== accessTokenUser.email)
      ) {
        context.logger.error(
          { args },
          'req.user.email does not match, signout or remove access token first.',
        )
        throw new Error(t('api/unexpected'))
      }
      user = req.user._raw
    } else {
      if (accessTokenUser) {
        if (pledge.user && pledge.user.email !== accessTokenUser.email) {
          await transaction.transactionRollback()
          return {
            // user must logout before he can submitPledge
            emailVerify: true,
          }
        }
        user = accessTokenUser._raw
      } else {
        if (!pledge.user) {
          throw new Error(t('api/signIn'))
        }
        user = await transaction.public.users.findOne({
          email: pledge.user.email,
        }) // try to load existing user by email
        if (user) {
          // any existing account requires login before pledging
          await transaction.transactionRollback()
          return {
            // user must login before he can submitPledge
            emailVerify: true,
          }
        } else {
          // create user
          user = await transaction.public.users.insertAndGet({
            email: pledge.user.email,
          })
        }
      }
    }

    // update user details
    if (
      (pledge.user &&
        (user.firstName !== pledge.user.firstName ||
          user.lastName !== pledge.user.lastName ||
          user.phoneNumber !== pledge.user.phoneNumber)) ||
      pledge.address
    ) {
      const address =
        pledge.address &&
        (await upsertAddress(
          { ...pledge.address, id: user.addressId },
          transaction,
          t,
        ))

      user = await transaction.public.users.updateAndGetOne(
        { id: user.id },
        {
          ...(pledge.user && {
            ...(pledge.user.firstName && { firstName: pledge.user.firstName }),
            ...(pledge.user.lastName && { lastName: pledge.user.lastName }),
            ...(pledge.user.phoneNumber && {
              phoneNumber: pledge.user.phoneNumber,
            }),
          }),
          ...(address?.id && { addressId: address?.id }),
        },
      )
    }

    // consents
    await ensureAllRequiredConsents({
      userId: user.id,
      consents,
      pgdb: transaction,
    })
    await saveConsents({
      userId: user.id,
      consents,
      req,
      pgdb: transaction,
    })

    const shippingAddress = await insertAddress(
      pledge.shippingAddress,
      transaction,
      t,
    )

    // insert pledge
    let newPledge = {
      userId: user.id,
      packageId,
      total: pledge.total,
      donation: donation,
      reason: pledge.reason,
      payload: pledge.payload,
      messageToClaimers: pledge.messageToClaimers,
      status: 'DRAFT',
      shippingAddressId: shippingAddress?.id,
    }
    newPledge = await transaction.public.pledges.insertAndGet(newPledge)

    // insert pledgeOptions
    const newPledgeOptions = await Promise.all(
      pledgeOptions.map((plo) => {
        plo.pledgeId = newPledge.id

        const pko = packageOptions.find((pko) => pko.id === plo.templateId)
        plo.vat = pko.vat
        plo.potPledgeOptionId = pko.potPledgeOptionId
        plo.accessGranted = pko.accessGranted
        // price change 2027: a kept 240.– is stored as 260.– item price with
        // −20.– donation (reduction), so receipt mail and analytics add up
        // (the PROLONG ABO option has userPrice: only if 240.– was taken)
        const kept = keptOption(plo)
        if (kept && plo.price === kept.price) {
          plo.price = pko.price
        }

        if (
          pko.reward &&
          pko.reward.rewardType === 'MembershipType' &&
          !plo.periods
        ) {
          plo.periods = pko.reward.defaultPeriods
        }

        // the FE doesn't distribute the surplus / donation amout to pledgeOptions
        // DONATE* packages always only have one packageOption
        if (pledgeOptions.length === 1) {
          plo.total = newPledge.total
        }

        return transaction.public.pledgeOptions.insertAndGet(plo)
      }),
    )
    newPledge.packageOptions = newPledgeOptions

    // commit transaction
    await transaction.transactionCommit()

    return {
      pledgeId: newPledge.id,
      userId: user.id,
    }
  } catch (e) {
    await transaction.transactionRollback()
    context.logger.error({ args, error: e }, 'submit pledge failed')
    throw e
  }
}
