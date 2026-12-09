// Workers Free allows 50 subrequests per invocation, database queries
// included. One budget covers a whole run; keep some slack.
const SUBREQUEST_LIMIT = 48
// Work left running after a reply is cut off 30 seconds later.
const REPLY_TIME_LIMIT_MS = 20_000
// Past the time limit nothing new starts, but requests still go out this much
// longer, so a run can save what it posted, release its lock and report.
// 20 + 7 seconds stays inside the 30.
const WRAP_UP_MS = 7_000
// Cron runs may take 15 minutes; a sync needs far less, even waiting out rate limits.
const CRON_TIME_LIMIT_MS = 5 * 60_000

class BudgetExhausted extends Error {
  constructor(message: string) {
    super(message)
    this.name = "BudgetExhausted"
  }
}

interface RequestBudget {
  /** Call before every fetch, retries included. Allowed a little past the time limit, to finish up. */
  take: () => void
  /** Whether `count` more fit, so a step isn't started only to be cut off halfway. */
  hasRoom: (count: number) => boolean
  /** Whether waiting this long still ends inside the run's time limit. */
  canWait: (ms: number) => boolean
  readonly used: number
}

const createBudget = (
  limit: number,
  timeLimitMs = REPLY_TIME_LIMIT_MS
): RequestBudget => {
  let used = 0
  const deadline = Date.now() + timeLimitMs
  return {
    take: () => {
      if (used >= limit) {
        throw new BudgetExhausted("Out of outbound requests for this run")
      }
      if (Date.now() >= deadline + WRAP_UP_MS) {
        throw new BudgetExhausted("Out of time for this run")
      }
      used += 1
    },
    hasRoom: (count) => limit - used >= count && Date.now() < deadline,
    canWait: (ms) => Date.now() + ms < deadline,
    get used() {
      return used
    },
  }
}

export {
  BudgetExhausted,
  createBudget,
  CRON_TIME_LIMIT_MS,
  REPLY_TIME_LIMIT_MS,
  SUBREQUEST_LIMIT,
  type RequestBudget,
}
