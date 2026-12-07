// Workers Free allows 50 outbound fetches per invocation; keep some slack.
const SYNC_REQUEST_LIMIT = 45

class BudgetExhausted extends Error {
  constructor() {
    super("Out of outbound requests for this run")
    this.name = "BudgetExhausted"
  }
}

interface RequestBudget {
  /** Call before every fetch, retries included. */
  take: () => void
  readonly used: number
}

const createBudget = (limit: number): RequestBudget => {
  let used = 0
  return {
    take: () => {
      if (used >= limit) throw new BudgetExhausted()
      used += 1
    },
    get used() {
      return used
    },
  }
}

export { BudgetExhausted, createBudget, SYNC_REQUEST_LIMIT, type RequestBudget }
