import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import type { Db, SqlValue, Statement } from "@/lib/db"

const MIGRATIONS_DIR = join(import.meta.dirname, "../../migrations")

// Round-trips through JSON to get a plain typed object out of node:sqlite.
const plain = <T>(value: object | null | undefined): T | null =>
  value ? JSON.parse(JSON.stringify(value)) : null

/** D1 stand-in on Node's built-in SQLite, with the real migrations applied. */
const createTestDb = (): Db => {
  const sqlite = new DatabaseSync(":memory:")
  const migrations = readdirSync(MIGRATIONS_DIR)
    .filter((file) => file.endsWith(".sql"))
    .sort()
  for (const file of migrations) {
    sqlite.exec(readFileSync(join(MIGRATIONS_DIR, file), "utf8"))
  }

  const statement = (query: string, values: SqlValue[]): Statement => ({
    bind: (...next) => statement(query, next),
    first: async <T>() => plain<T>(sqlite.prepare(query).get(...values)),
    all: async <T>() => ({
      results: plain<T[]>(sqlite.prepare(query).all(...values)) ?? [],
    }),
    run: async () => {
      const { changes } = sqlite.prepare(query).run(...values)
      return { meta: { changes: Number(changes) } }
    },
  })

  return { prepare: (query) => statement(query, []) }
}

export { createTestDb }
