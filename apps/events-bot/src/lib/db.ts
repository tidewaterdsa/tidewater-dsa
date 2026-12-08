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

export type { Db, SqlValue, Statement }
