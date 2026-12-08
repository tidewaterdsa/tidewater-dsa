import { describe, expect, it } from "vitest"
import { acquireSyncLock } from "@/lib/bot-state"
import { createTestDb } from "./support/test-db"

const NOW = new Date("2026-12-07T17:00:00Z")

describe("acquireSyncLock", () => {
  it("lets one sync in at a time", async () => {
    const db = createTestDb()

    const release = await acquireSyncLock(db, NOW)
    expect(release).not.toBeNull()
    expect(await acquireSyncLock(db, NOW)).toBeNull()

    await release?.()
    expect(await acquireSyncLock(db, NOW)).not.toBeNull()
  })

  it("frees a lock that a crashed run never released", async () => {
    const db = createTestDb()
    await acquireSyncLock(db, NOW)

    const later = new Date(NOW.getTime() + 6 * 60 * 1000)
    expect(await acquireSyncLock(db, later)).not.toBeNull()
  })
})
