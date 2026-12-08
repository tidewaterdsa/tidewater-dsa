import { afterEach, describe, expect, it, vi } from "vitest"
import { createBudget } from "@/lib/budget"
import { countQueries, type Db } from "@/lib/db"
import { syncEvents } from "@/lib/sync"
import type { ActionNetworkEvent } from "@/types"
import { createFakeApis } from "./support/fake-apis"
import { createTestDb } from "./support/test-db"

const GUILD = "guild-1"
const CHANNEL = "channel-1"
// Noon and 3am Eastern, a few days before the event.
const NOON = new Date("2026-12-07T17:00:00Z")
const NIGHT = new Date("2026-12-07T08:00:00Z")
const PAGE = "https://actionnetwork.org/events/chapter-meeting"

// 7pm Eastern on Dec 9; Action Network sends local time with a "Z".
const anEvent = (overrides: ActionNetworkEvent = {}): ActionNetworkEvent => ({
  identifiers: ["action_network:an-1"],
  title: "Chapter meeting",
  browser_url: PAGE,
  start_date: "2026-12-09T19:00:00Z",
  status: "confirmed",
  location: { venue: "Union Hall", locality: "Norfolk" },
  ...overrides,
})

const readingGroup = (): ActionNetworkEvent =>
  anEvent({
    identifiers: ["action_network:an-2"],
    title: "Reading group",
    browser_url: "https://actionnetwork.org/events/reading-group",
    start_date: "2026-12-11T19:00:00Z",
  })

const setup = (initial: ActionNetworkEvent[]) => {
  const apis = createFakeApis(initial)
  vi.stubGlobal("fetch", apis.fetch)
  const plain = createTestDb()
  /** Writes to the events table, to check unchanged events are left alone. */
  const eventWrites: string[] = []
  const db: Db = {
    prepare: (query) => {
      if (query.includes("INSERT INTO events")) eventWrites.push(query)
      return plain.prepare(query)
    },
  }

  const sync = ({ now = NOON, requestLimit = 45, countDb = false } = {}) => {
    const budget = createBudget(requestLimit)
    return syncEvents({
      db: countDb ? countQueries(db, budget) : db,
      token: "bot-token",
      apiKey: "an-key",
      budget,
      guildId: GUILD,
      channelId: CHANNEL,
      now,
    })
  }

  return { apis, sync, eventWrites }
}

type FakeApis = ReturnType<typeof createFakeApis>

const onlyEvent = (apis: FakeApis) => {
  expect(apis.events.size).toBe(1)
  const [[id, event]] = [...apis.events]
  return { id, ...event }
}

const onlyMessage = (apis: FakeApis) => {
  expect(apis.messages.size).toBe(1)
  const [[id, body]] = [...apis.messages]
  return { id, body }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("syncEvents", () => {
  it("posts a new event once, with the event and post linking each other", async () => {
    const { apis, sync } = setup([anEvent()])

    const report = await sync()
    expect(report).toMatchObject({ created: 1, posted: 1, stoppedEarly: false })

    const event = onlyEvent(apis)
    const message = onlyMessage(apis)
    expect(event.body?.description).toContain(
      `https://discord.com/channels/${GUILD}/${CHANNEL}/${message.id}`
    )
    expect(JSON.stringify(message.body.components)).toContain(
      `https://discord.com/events/${GUILD}/${event.id}`
    )

    apis.calls.length = 0
    const again = await sync()
    expect(again).toMatchObject({ created: 0, posted: 0, updated: 0 })
    expect(apis.calls).toEqual([
      "GET /api/v2/events",
      `GET /api/v10/guilds/${GUILD}/scheduled-events`,
    ])
  })

  it("skips hidden, cancelled, unconfirmed and finished events", async () => {
    const { apis, sync } = setup([
      anEvent({ "action_network:hidden": true }),
      anEvent({ identifiers: ["action_network:c"], status: "cancelled" }),
      anEvent({ identifiers: ["action_network:t"], status: "tentative" }),
      anEvent({
        identifiers: ["action_network:p"],
        start_date: "2026-11-30T19:00:00Z",
      }),
    ])

    await sync()
    expect(apis.events.size).toBe(0)
    expect(apis.messages.size).toBe(0)
  })

  it("takes an event down when it's hidden later", async () => {
    const { apis, sync } = setup([anEvent()])
    await sync()

    apis.setActionNetworkEvents([anEvent({ "action_network:hidden": true })])
    const report = await sync()

    expect(report.removed).toBe(1)
    expect(apis.events.size).toBe(0)
    expect(apis.messages.size).toBe(0)
  })

  it("takes an event down when it's deleted from Action Network", async () => {
    const { apis, sync } = setup([anEvent(), readingGroup()])
    await sync()

    apis.setActionNetworkEvents([readingGroup()])
    const report = await sync()

    expect(report.removed).toBe(1)
    expect(apis.events.size).toBe(1)
    expect(apis.messages.size).toBe(1)
  })

  it("keeps a long event that falls out of the lookback window", async () => {
    // Nov 28 to Dec 8, Eastern. A week on, the date filter drops it.
    const retreat = anEvent({
      start_date: "2026-11-28T10:00:00Z",
      end_date: "2026-12-08T18:00:00Z",
    })
    const { apis, sync } = setup([retreat, readingGroup()])
    await sync({ now: new Date("2026-11-27T17:00:00Z") })

    apis.setActionNetworkEvents([readingGroup()])
    const report = await sync()

    expect(report.removed).toBe(0)
    expect(apis.events.size).toBe(2)
  })

  it("marks the post cancelled and drops the Discord event when cancelled", async () => {
    const { apis, sync } = setup([anEvent()])
    await sync()

    apis.setActionNetworkEvents([anEvent({ status: "cancelled" })])
    const report = await sync()

    expect(report.cancelled).toBe(1)
    expect(apis.events.size).toBe(0)
    const message = onlyMessage(apis)
    expect(message.body.content).toContain("Cancelled")
    expect(message.body.components).toEqual([])
  })

  it("edits in place when the time changes, so Interested survives", async () => {
    const { apis, sync } = setup([anEvent()])
    await sync()
    const before = onlyEvent(apis)

    apis.setActionNetworkEvents([
      anEvent({ start_date: "2026-12-10T19:00:00Z" }),
    ])
    const report = await sync()

    const later = new Date("2026-12-11T00:00:00Z")
    expect(report).toMatchObject({ created: 0, posted: 0, updated: 2 })
    const after = onlyEvent(apis)
    expect(after.id).toBe(before.id)
    expect(after.body?.scheduled_start_time).toBe(later.toISOString())
    expect(JSON.stringify(onlyMessage(apis).body.embeds)).toContain(
      `<t:${later.getTime() / 1000}:F>`
    )
  })

  it("takes over the old bot's copy with the most Interested and clears its other copies", async () => {
    const { apis, sync } = setup([anEvent()])
    const busiest = apis.addExisting({
      description: `RSVP on Action Network: ${PAGE}\nSign Up ID: 1514967337135243346`,
      userCount: 5,
      byBot: true,
    })
    apis.addExisting({
      description: `RSVP on Action Network: ${PAGE}`,
      userCount: 2,
      byBot: true,
    })
    const byHand = apis.addExisting({
      description: `Details at ${PAGE}`,
      userCount: 1,
      byBot: false,
    })
    const differentEvent = apis.addExisting({
      description: `RSVP on Action Network: ${PAGE}-2`,
      userCount: 9,
      byBot: true,
    })

    const report = await sync()

    expect(report).toMatchObject({
      created: 0,
      adopted: 1,
      duplicatesDeleted: 1,
    })
    expect([...apis.events.keys()].sort()).toEqual(
      [busiest, byHand, differentEvent].sort()
    )
    expect(apis.events.get(busiest)?.body?.description).toContain(
      `Event page: ${PAGE}`
    )
  })

  it("recreates a Discord event someone deleted by hand", async () => {
    const { apis, sync } = setup([anEvent()])
    await sync()
    apis.events.clear()

    const report = await sync()

    expect(report.created).toBe(1)
    expect(apis.events.size).toBe(1)
  })

  it("leaves everything up when Action Network returns nothing", async () => {
    const { apis, sync } = setup([anEvent()])
    await sync()

    apis.setActionNetworkEvents([])
    const report = await sync()

    expect(report.removed).toBe(0)
    expect(apis.events.size).toBe(1)
    expect(apis.messages.size).toBe(1)
  })

  it("changes nothing when Action Network fails", async () => {
    const { apis, sync } = setup([anEvent()])
    await sync()

    apis.failActionNetwork(503)
    await expect(sync()).rejects.toThrow("503")
    expect(apis.events.size).toBe(1)
    expect(apis.messages.size).toBe(1)
  })

  it("holds new posts overnight but still creates the Discord event", async () => {
    const { apis, sync } = setup([anEvent()])

    const night = await sync({ now: NIGHT })
    expect(night).toMatchObject({ created: 1, posted: 0 })
    expect(apis.messages.size).toBe(0)

    const morning = await sync()
    expect(morning).toMatchObject({ created: 0, posted: 1 })
  })

  it("doesn't post events that have already started", async () => {
    // 11am to 1pm Eastern, around NOON.
    const { apis, sync } = setup([
      anEvent({
        start_date: "2026-12-07T11:00:00Z",
        end_date: "2026-12-07T13:00:00Z",
      }),
    ])

    await sync()
    expect(apis.events.size).toBe(0)
    expect(apis.messages.size).toBe(0)
  })

  it("picks up where it left off after running out of requests, without duplicates", async () => {
    const { apis, sync } = setup([anEvent(), readingGroup()])

    const first = await sync({ requestLimit: 4 })
    expect(first.stoppedEarly).toBe(true)

    const next = await sync()
    expect(next.stoppedEarly).toBe(false)
    expect(apis.events.size).toBe(2)
    expect(apis.messages.size).toBe(2)
  })

  it("never starts an event it can't finish, counting database queries", async () => {
    const phoneBank = anEvent({
      identifiers: ["action_network:an-3"],
      title: "Phone bank",
      browser_url: "https://actionnetwork.org/events/phone-bank",
      start_date: "2026-12-12T19:00:00Z",
    })
    const { apis, sync } = setup([anEvent(), readingGroup(), phoneBank])

    const first = await sync({ requestLimit: 30, countDb: true })
    expect(first.stoppedEarly).toBe(true)
    expect(first.posted).toBe(2)

    await sync()
    expect(apis.events.size).toBe(3)
    expect(apis.messages.size).toBe(3)
  })

  it("records what happened to each event, for the organizer log", async () => {
    const { apis, sync } = setup([anEvent()])

    const first = await sync()
    expect(first.changes).toEqual([
      {
        eventId: "an-1",
        title: "Chapter meeting",
        startsAt: new Date("2026-12-10T00:00:00Z"),
        actions: ["new", "announced"],
      },
    ])

    apis.setActionNetworkEvents([anEvent({ "action_network:hidden": true })])
    const next = await sync()
    expect(next.changes).toMatchObject([{ actions: ["taken down"] }])
  })

  it("records why an event failed, and carries on with the rest", async () => {
    const { apis, sync } = setup([anEvent(), readingGroup()])
    apis.failDiscord("POST", /\/scheduled-events$/, 400)

    const report = await sync()

    expect(report.failures).toHaveLength(2)
    expect(report.failures[0]).toMatchObject({
      eventId: "an-1",
      title: "Chapter meeting",
      reason: expect.stringContaining("failed with 400"),
    })
  })

  it("leaves the database alone for events that haven't changed", async () => {
    const { sync, eventWrites } = setup([anEvent(), readingGroup()])
    await sync()
    eventWrites.length = 0

    const report = await sync()

    expect(report).toMatchObject({ created: 0, posted: 0, updated: 0 })
    expect(eventWrites).toHaveLength(0)
  })
})
