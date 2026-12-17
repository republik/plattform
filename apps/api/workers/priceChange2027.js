const { BaseWorker } = require('@orbiting/backend-modules-job-queue')
const { publish } = require('@orbiting/backend-modules-slack')
const {
  autoSwitchDue,
  switchProlongPrice,
} = require('@orbiting/backend-modules-republik/lib/priceChange2027/prolongPrice')

const { SLACK_CHANNEL_IT_MONITOR } = process.env

/**
 * Price change 2027: switches the PROLONG ABO option (manual prolong) from
 * 240.– to 260.– right after 01.01.2027 00:00 Europe/Zurich. Does nothing
 * outside the switch window. Remove (and unschedule) after January 2027.
 */
class PriceChange2027ProlongPriceWorker extends BaseWorker {
  constructor(pgboss, logger, context) {
    super(pgboss, logger, context)
    this.queue = 'price-change-2027:prolong-price'
  }

  async perform() {
    if (!autoSwitchDue(new Date())) return
    const ids = await switchProlongPrice(this.context.pgdb)
    if (ids.length === 0) return
    const message = `Preise 2027: PROLONG ABO option(s) ${ids.join(
      ', ',
    )} switched from 240.– to 260.– (manual prolong)`
    await this.notify(`:white_check_mark: ${message}`)
  }

  async notify(message) {
    console.log(message)
    try {
      await publish(SLACK_CHANNEL_IT_MONITOR, message)
    } catch (e) {
      console.warn(e)
    }
  }
}

module.exports = {
  PriceChange2027ProlongPriceWorker,
}
