import type { RequestBudget } from "./budget"

type SqlValue = string | number | null

/** The slice of D1 the bot uses, so tests can run against plain SQLite. */
interface Statement {
  bind(...values: SqlValue[]): Statement
  first<T>(): Promise<T | null>
  all<T>(): Promise<{ results: T[] }>
  run(): Promise<{ meta: { changes: number } }>
}

interface Db {
  prepare(query: string): Statement
}

/** Counts every query against the run's budget; Cloudflare counts them as subrequests. */
const countQueries = (db: Db, budget: RequestBudget): Db => {
  const counted = (statement: Statement): Statement => ({
    bind: (...values) => counted(statement.bind(...values)),
    first: async <T>() => {
      budget.take()
      return statement.first<T>()
    },
    all: async <T>() => {
      budget.take()
      return statement.all<T>()
    },
    run: async () => {
      budget.take()
      return statement.run()
    },
  })
  return { prepare: (query) => counted(db.prepare(query)) }
}

/** The same env, with its database counted against `budget`. */
const withCountedDb = <E extends { EVENTS_DB?: Db }>(
  env: E,
  budget: RequestBudget
): E => ({
  ...env,
  EVENTS_DB: env.EVENTS_DB && countQueries(env.EVENTS_DB, budget),
})

export { countQueries, withCountedDb, type Db, type SqlValue, type Statement }
