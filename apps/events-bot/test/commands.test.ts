import { afterEach, describe, expect, it, vi } from "vitest"
import { getState, setState } from "@/lib/bot-state"
import {
  registerCommands,
  SYNC_COMMAND_ID_KEY,
  syncSummary,
} from "@/lib/commands"
import type { Db } from "@/lib/db"
import type { SyncReport } from "@/lib/sync"
import { createFakeApis } from "./support/fake-apis"
import { createTestDb } from "./support/test-db"

const envFor = (db: Db) => ({
  EVENTS_DB: db,
  DISCORD_APPLICATION_ID: "app-1",
  DISCORD_GUILD_ID: "guild-1",
  DISCORD_BOT_TOKEN: "bot-token",
})

const report = (overrides: Partial<SyncReport> = {}): SyncReport => ({
  created: 0,
  adopted: 0,
  posted: 0,
  updated: 0,
  cancelled: 0,
  removed: 0,
  duplicatesDeleted: 0,
  failed: 0,
  stoppedEarly: false,
  changes: [],
  failures: [],
  ...overrides,
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("registerCommands", () => {
  it("registers once, then again only when the definitions change", async () => {
    const apis = createFakeApis([])
    vi.stubGlobal("fetch", apis.fetch)
    const db = createTestDb()

    expect(await registerCommands(envFor(db))).toBe("registered")
    expect(await registerCommands(envFor(db))).toBe("unchanged")
    expect(apis.commandPuts).toHaveLength(1)

    await setState(db, "commands_fingerprint", "older-definitions")
    expect(await registerCommands(envFor(db))).toBe("registered")
    expect(apis.commandPuts).toHaveLength(2)
  })

  it("remembers /sync's ID, which admins' access settings are keyed by", async () => {
    const apis = createFakeApis([])
    vi.stubGlobal("fetch", apis.fetch)
    const db = createTestDb()

    await registerCommands(envFor(db))
    expect(await getState(db, SYNC_COMMAND_ID_KEY)).toBe("command-sync")
  })

  it("keeps /sync to admins until they grant it, and /events open", async () => {
    const apis = createFakeApis([])
    vi.stubGlobal("fetch", apis.fetch)

    await registerCommands(envFor(createTestDb()))

    const [commands] = apis.commandPuts
    const byName = new Map(commands.map((command) => [command.name, command]))
    expect(byName.get("sync")?.default_member_permissions).toBe("0")
    expect(byName.get("events")?.default_member_permissions).toBeUndefined()
  })
})

describe("syncSummary", () => {
  it("lists only what changed", () => {
    const outcome = {
      status: "done" as const,
      requests: 6,
      report: report({ created: 2, posted: 2 }),
    }
    expect(syncSummary(outcome)).toBe("✅ Sync complete: 2 new, 2 announced.")
  })

  it("says so when nothing changed", () => {
    const outcome = { status: "done" as const, requests: 2, report: report() }
    expect(syncSummary(outcome)).toBe("✅ Sync complete: nothing changed.")
  })

  it("flags failed events and early stops", () => {
    const outcome = {
      status: "done" as const,
      requests: 45,
      report: report({ updated: 1, failed: 2, stoppedEarly: true }),
    }
    const summary = syncSummary(outcome)
    expect(summary).toContain("2 events failed")
    expect(summary).toContain("Run `/sync` again to keep going")
  })

  it("explains a sync that's already running", () => {
    expect(syncSummary({ status: "busy" })).toContain("already running")
  })
})
