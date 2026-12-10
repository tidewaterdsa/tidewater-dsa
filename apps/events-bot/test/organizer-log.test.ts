import { afterEach, describe, expect, it, vi } from "vitest"
import { createBudget } from "@/lib/budget"
import { reportToOrganizers } from "@/lib/organizer-log"
import type { SyncOutcome } from "@/lib/run-sync"
import type { SyncChange, SyncReport } from "@/lib/sync"
import { createFakeApis } from "./support/fake-apis"
import { createTestDb } from "./support/test-db"

const LOG = "log-1"
// Saturday Dec 12, 7pm Eastern.
const SATURDAY = new Date("2026-12-13T00:00:00Z")

const change = (overrides: Partial<SyncChange> = {}): SyncChange => ({
  eventId: "an-1",
  title: "Phone bank",
  startsAt: SATURDAY,
  actions: ["new", "announced"],
  ...overrides,
})

const done = (overrides: Partial<SyncReport> = {}): SyncOutcome => ({
  status: "done",
  requests: 5,
  report: {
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
  },
})

const setup = (logChannel = LOG) => {
  const apis = createFakeApis([])
  vi.stubGlobal("fetch", apis.fetch)
  const env = {
    EVENTS_DB: createTestDb(),
    ORGANIZER_LOG_CHANNEL_ID: logChannel,
    DISCORD_BOT_TOKEN: "t",
  }
  const report = (outcome: SyncOutcome, trigger = "hourly run") =>
    reportToOrganizers(env, outcome, trigger, createBudget(48))
  const posted = () => [...apis.messages.values()].map((m) => m.content)
  return { apis, report, posted }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("reportToOrganizers", () => {
  it("posts a heartbeat when nothing changed, keeping only the latest", async () => {
    const { apis, report, posted } = setup()

    await report(done())
    const [first] = apis.messages.keys()
    await report(done())

    expect(posted()).toEqual(["✅ **Sync** (hourly run): nothing changed"])
    expect(apis.messages.has(first)).toBe(false)
  })

  it("keeps changes, failures and unfinished runs", async () => {
    const { report, posted } = setup()

    await report(done())
    await report(done({ changes: [change()] }))
    await report({ status: "failed", reason: "Action Network API 503" })
    await report(done({ stoppedEarly: true }))
    await report(done())

    expect(posted()).toEqual([
      "✅ **Sync** (hourly run): 1 event changed\n• **Phone bank** (Sat Dec 12): new, announced",
      "❌ **Sync failed** (hourly run): Action Network API 503",
      "✅ **Sync** (hourly run): nothing changed\n⏳ Not finished; the next run carries on.",
      "✅ **Sync** (hourly run): nothing changed",
    ])
  })

  it("carries on when the last heartbeat was deleted by hand", async () => {
    const { apis, report, posted } = setup()
    const errors = vi.spyOn(console, "error").mockImplementation(() => {})

    await report(done())
    apis.messages.clear()
    await report(done())
    await report(done())

    expect(posted()).toEqual(["✅ **Sync** (hourly run): nothing changed"])
    expect(errors).not.toHaveBeenCalled()
  })

  it("posts routine runs silently, but notifies about problems", async () => {
    const { apis, report } = setup()

    await report(done())
    await report({ status: "failed", reason: "Action Network API 401" })
    await report(
      done({
        failures: [{ eventId: "an-1", title: "Phone bank", reason: "400" }],
      })
    )

    const flags = [...apis.messages.values()].map((message) => message.flags)
    expect(flags).toEqual([4096, undefined, undefined])
  })

  it("lists what changed, event by event, and who ran it", async () => {
    const { apis, report, posted } = setup()

    await report(
      done({
        changes: [
          change(),
          change({
            eventId: "an-2",
            title: "Reading group",
            actions: ["cancelled"],
          }),
        ],
      }),
      "/sync by <@member-1>"
    )

    expect(posted()).toEqual([
      [
        "✅ **Sync** (/sync by <@member-1>): 2 events changed",
        "• **Phone bank** (Sat Dec 12): new, announced",
        "• **Reading group** (Sat Dec 12): cancelled",
      ].join("\n"),
    ])
    const [message] = apis.messages.values()
    expect(message.allowed_mentions).toEqual({ parse: [] })
  })

  it("posts the error every run that fails, then the next success", async () => {
    const { report, posted } = setup()
    const failed: SyncOutcome = {
      status: "failed",
      reason: "Action Network API 401: Unauthorized",
    }

    await report(failed)
    await report(failed)
    await report(done())

    expect(posted()).toEqual([
      "❌ **Sync failed** (hourly run): Action Network API 401: Unauthorized",
      "❌ **Sync failed** (hourly run): Action Network API 401: Unauthorized",
      "✅ **Sync** (hourly run): nothing changed",
    ])
  })

  it("treats missing settings as a failure", async () => {
    const { report, posted } = setup()

    await report({
      status: "not-configured",
      missing: ["ACTION_NETWORK_API_KEY"],
    })
    expect(posted()).toEqual([
      "❌ **Sync failed** (hourly run): the bot is missing settings: ACTION_NETWORK_API_KEY",
    ])
  })

  it("flags events that failed, with the reason", async () => {
    const { report, posted } = setup()

    await report(
      done({
        failures: [
          {
            eventId: "an-1",
            title: "Phone bank",
            reason: "Discord POST /guilds/1/scheduled-events failed with 400",
          },
        ],
      })
    )

    expect(posted()).toEqual([
      [
        "⚠️ **Sync** (hourly run): nothing changed, 1 event failed",
        "⚠️ **Phone bank** failed: Discord POST /guilds/1/scheduled-events failed with 400",
      ].join("\n"),
    ])
  })

  it("keeps a big run within one message", async () => {
    const { report, posted } = setup()
    const changes = Array.from({ length: 20 }, (_, i) =>
      change({ eventId: `an-${i}`, title: `Event ${i}`, actions: ["updated"] })
    )

    await report(done({ changes, stoppedEarly: true }))

    const lines = posted()[0]?.split("\n") ?? []
    expect(lines).toHaveLength(18)
    expect(lines[0]).toBe("✅ **Sync** (hourly run): 20 events changed")
    expect(lines.at(-2)).toBe("…and 5 more")
    expect(lines.at(-1)).toBe("⏳ Not finished; the next run carries on.")
  })

  it("stays out of the way of a sync that's already running", async () => {
    const { report, posted } = setup()

    await report({ status: "busy" })
    expect(posted()).toEqual([])
  })

  it("posts nothing without a log channel", async () => {
    const { report, posted } = setup("")

    await report(done())
    expect(posted()).toEqual([])
  })
})
