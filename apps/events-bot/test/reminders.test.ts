import { afterEach, describe, expect, it, vi } from "vitest"
import { createBudget } from "@/lib/budget"
import { countQueries } from "@/lib/db"
import { saveEvent, type StoredEvent } from "@/lib/events-store"
import { sendReminders } from "@/lib/reminders"
import { syncEvents } from "@/lib/sync"
import type { ActionNetworkEvent } from "@/types"
import { createFakeApis } from "./support/fake-apis"
import { createTestDb } from "./support/test-db"

const GUILD = "guild-1"
const CHANNEL = "channel-1"
const DISCORD_EPOCH = 1_420_070_400_000

// Monday Dec 14, 6:30pm Eastern.
const MEETING = "2026-12-14T23:30:00.000Z"
// Five past an Eastern hour (UTC-5 in December) on the day, and a week before.
const DAY_OF = (hour: number) => new Date(Date.UTC(2026, 11, 14, hour + 5, 5))
const WEEK_BEFORE = (hour: number) =>
  new Date(Date.UTC(2026, 11, 7, hour + 5, 5))

const storedEvent = (overrides: Partial<StoredEvent> = {}): StoredEvent => ({
  an_id: "an-1",
  title: "Southside Weekly Social",
  url: "https://actionnetwork.org/events/southside-weekly-social",
  location: null,
  starts_at: MEETING,
  ends_at: null,
  state: "listed",
  discord_event_id: "event-1",
  event_fingerprint: null,
  // Not a real Discord ID, so it reads as an old announcement.
  message_id: "msg-1",
  message_fingerprint: null,
  updated_at: MEETING,
  ...overrides,
})

/** A Discord ID made at `time`, as Discord would. */
const snowflakeAt = (time: Date): string =>
  String(BigInt(time.getTime() - DISCORD_EPOCH) << 22n)

const setup = async (events: Partial<StoredEvent>[] = [{}]) => {
  const apis = createFakeApis([])
  vi.stubGlobal("fetch", apis.fetch)
  const db = createTestDb()
  for (const overrides of events) await saveEvent(db, storedEvent(overrides))

  const env = {
    EVENTS_DB: db,
    DISCORD_GUILD_ID: GUILD,
    EVENTS_CHANNEL_ID: CHANNEL,
    DISCORD_BOT_TOKEN: "bot-token",
  }
  const remind = (now: Date, budget = createBudget(48)) =>
    sendReminders({ ...env, EVENTS_DB: countQueries(db, budget) }, now, budget)

  const posted = () => [...apis.messages.values()]
  return { apis, db, remind, posted }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("sendReminders", () => {
  it("reminds on the day from 7am Eastern, once, with an RSVP button", async () => {
    const { remind, posted } = await setup()

    expect(await remind(DAY_OF(6))).toMatchObject({ sent: 0 })
    expect(await remind(DAY_OF(7))).toMatchObject({ sent: 1 })
    expect(await remind(DAY_OF(8))).toMatchObject({ sent: 0 })

    const [reminder] = posted()
    expect(posted()).toHaveLength(1)
    expect(reminder.content).toBe(
      "Comrades! ☭🌹 **Southside Weekly Social** is happening today at <t:1797291000:t>! Don't forget to RSVP if you are going!"
    )
    const buttons = JSON.stringify(reminder.components)
    expect(buttons).toContain('"custom_id":"rsvp:an-1"')
    expect(buttons).toContain("Add to Google Calendar")
    expect(reminder.allowed_mentions).toEqual({ parse: [] })
  })

  it("reminds a week ahead from 8am Eastern", async () => {
    const { remind, posted } = await setup()

    expect(await remind(WEEK_BEFORE(7))).toMatchObject({ sent: 0 })
    expect(await remind(WEEK_BEFORE(8))).toMatchObject({ sent: 1 })

    expect(posted()[0].content).toBe(
      "Comrades! ☭🌹 Reminder, **Southside Weekly Social** is happening in a week on <t:1797291000:F>, please RSVP if you plan on attending!"
    )
  })

  it("catches up later the same day after a missed run, but not at night", async () => {
    const { remind, posted } = await setup([
      {},
      // 10pm Eastern, so it hasn't started by 9pm.
      {
        an_id: "an-2",
        title: "Late meeting",
        starts_at: "2026-12-15T03:00:00.000Z",
      },
    ])

    expect(await remind(DAY_OF(21))).toMatchObject({ sent: 0 })
    expect(await remind(DAY_OF(13))).toMatchObject({ sent: 2 })
    expect(posted()).toHaveLength(2)
  })

  it("skips events that are down, unannounced or announced in the last day", async () => {
    const { remind } = await setup([
      { an_id: "cancelled", state: "cancelled" },
      { an_id: "removed", state: "removed" },
      { an_id: "unannounced", message_id: null },
      {
        an_id: "fresh",
        message_id: snowflakeAt(new Date(DAY_OF(7).getTime() - 3_600_000)),
      },
      { an_id: "started", starts_at: "2026-12-14T12:00:00.000Z" },
    ])

    expect(await remind(DAY_OF(7))).toMatchObject({ sent: 0, failed: 0 })
  })

  it("leaves a reminder for later rather than post one it can't record", async () => {
    const { remind, posted } = await setup([
      {},
      { an_id: "an-2", title: "Reading group" },
    ])

    // One query to find them, then room for one post and its record.
    const first = await remind(DAY_OF(7), createBudget(4))
    expect(first).toMatchObject({ sent: 1, stoppedEarly: true })

    expect(await remind(DAY_OF(8))).toMatchObject({ sent: 1 })
    expect(posted()).toHaveLength(2)
  })

  it("deletes the reminders when the event is taken down", async () => {
    // Wednesday Dec 9, 7pm Eastern, in Action Network's local-with-Z format.
    const event: ActionNetworkEvent = {
      identifiers: ["action_network:an-1"],
      title: "Chapter meeting",
      browser_url: "https://actionnetwork.org/events/chapter-meeting",
      start_date: "2026-12-09T19:00:00Z",
      status: "confirmed",
    }
    const apis = createFakeApis([event])
    vi.stubGlobal("fetch", apis.fetch)
    const db = createTestDb()
    const sync = (now: Date) =>
      syncEvents({
        db,
        token: "bot-token",
        apiKey: "an-key",
        budget: createBudget(48),
        guildId: GUILD,
        channelId: CHANNEL,
        now,
      })
    const env = {
      EVENTS_DB: db,
      DISCORD_GUILD_ID: GUILD,
      EVENTS_CHANNEL_ID: CHANNEL,
      DISCORD_BOT_TOKEN: "bot-token",
    }

    await sync(new Date("2026-12-07T17:00:00Z"))
    const dayOf = new Date("2026-12-09T12:05:00Z")
    await sendReminders(env, dayOf, createBudget(48))
    expect(apis.messages.size).toBe(2)

    apis.setActionNetworkEvents([{ ...event, "action_network:hidden": true }])
    await sync(new Date("2026-12-09T12:10:00Z"))

    expect(apis.messages.size).toBe(0)
    expect(await sendReminders(env, dayOf, createBudget(48))).toMatchObject({
      sent: 0,
    })
  })
})
