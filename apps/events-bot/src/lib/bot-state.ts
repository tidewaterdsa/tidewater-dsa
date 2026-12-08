import type { Db } from "./db"

const SYNC_LOCK = "sync_lock"
// Well past a normal sync. A crashed run's lock frees itself after this.
const SYNC_LOCK_MS = 5 * 60 * 1000

const getState = async (db: Db, key: string): Promise<string | null> => {
  const row = await db
    .prepare("SELECT value FROM bot_state WHERE key = ?")
    .bind(key)
    .first<{ value: string }>()
  return row?.value ?? null
}

const setState = (db: Db, key: string, value: string) =>
  db
    .prepare(
      `INSERT INTO bot_state (key, value) VALUES (?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value`
    )
    .bind(key, value)
    .run()

/**
 * Stops the hourly run and `/sync` from posting the same event twice.
 * Returns a release function, or null if another sync holds the lock.
 */
const acquireSyncLock = async (
  db: Db,
  now: Date
): Promise<(() => Promise<void>) | null> => {
  const expires = new Date(now.getTime() + SYNC_LOCK_MS).toISOString()
  // Only takes over an existing lock once it has expired.
  const { meta } = await db
    .prepare(
      `INSERT INTO bot_state (key, value) VALUES (?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value
       WHERE bot_state.value < ?`
    )
    .bind(SYNC_LOCK, expires, now.toISOString())
    .run()
  if (meta.changes === 0) return null

  return async () => {
    await db
      .prepare("DELETE FROM bot_state WHERE key = ? AND value = ?")
      .bind(SYNC_LOCK, expires)
      .run()
  }
}

export { acquireSyncLock, getState, setState }
