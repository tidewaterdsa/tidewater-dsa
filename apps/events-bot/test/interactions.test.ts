import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import { acquireSyncLock } from "@/lib/bot-state"
import { saveEvent } from "@/lib/events-store"
import { handleInteraction } from "@/lib/interactions"
import type { ActionNetworkEvent } from "@/types"
import { command, createDiscordSigner, GUILD } from "./support/discord-requests"
import {
  CHANNEL,
  LOG_CHANNEL,
  NOW,
  setupInteractions,
  storedEvent,
} from "./support/interaction-harness"

let signer: Awaited<ReturnType<typeof createDiscordSigner>>

beforeAll(async () => {
  signer = await createDiscordSigner()
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("handleInteraction", () => {
  it("rejects anything not signed with the app's key", async () => {
    const { env, ctx } = setupInteractions(signer)

    const request = await signer.forged({ type: 1 })
    const res = await handleInteraction(request, env, ctx)
    expect(res.status).toBe(401)
  })

  it("answers Discord's ping", async () => {
    const { send } = setupInteractions(signer)

    const res = await send({ type: 1 })
    expect(await res.json()).toEqual({ type: 1 })
  })

  it("ignores commands from other servers", async () => {
    const { send } = setupInteractions(signer)

    const res = await send(command("events", [], { guildId: "someone-elses" }))
    const body = await res.json()
    expect(body.data.content).toContain(
      "only works in the Tidewater DSA server"
    )
    expect(body.data.flags).toBe(64)
  })
})

describe("/events", () => {
  it("lists upcoming events privately, with links to their posts", async () => {
    const { db, send } = setupInteractions(signer)
    await saveEvent(db, storedEvent())
    await saveEvent(
      db,
      storedEvent({
        an_id: "past",
        title: "Last week's meeting",
        starts_at: "2026-11-30T00:00:00.000Z",
      })
    )
    await saveEvent(
      db,
      storedEvent({ an_id: "gone", title: "Hidden event", state: "removed" })
    )

    const body = await (await send(command("events"))).json()

    expect(body.data.flags).toBe(64)
    const list = body.data.embeds[0].description
    expect(list).toContain("Chapter meeting")
    expect(list).toContain(
      `https://discord.com/channels/${GUILD}/${CHANNEL}/msg-1`
    )
    expect(list).not.toContain("Last week's meeting")
    expect(list).not.toContain("Hidden event")
  })

  it("says when nothing is coming up", async () => {
    const { send } = setupInteractions(signer)

    const body = await (await send(command("events"))).json()
    expect(body.data.content).toBe("No upcoming events right now.")
  })
})

describe("/sync", () => {
  const upcoming: ActionNetworkEvent = {
    identifiers: ["action_network:an-1"],
    title: "Chapter meeting",
    browser_url: "https://actionnetwork.org/events/chapter-meeting",
    start_date: "2026-12-09T19:00:00Z",
    status: "confirmed",
  }

  it("answers privately right away, then reports what changed", async () => {
    const { apis, sendAndSettle } = setupInteractions(signer, {
      actionNetworkEvents: [upcoming],
    })

    const body = await sendAndSettle(command("sync"))

    expect(body).toEqual({ type: 5, data: { flags: 64 } })
    expect(apis.replyEdits[0].content).toMatch(
      /^✅ Sync complete: 1 new, 1 announced\.\n/
    )
    expect(apis.events.size).toBe(1)
  })

  it("registers changed commands too, so a deploy needn't wait an hour", async () => {
    const { apis, sendAndSettle } = setupInteractions(signer)

    await sendAndSettle(command("sync"))
    await sendAndSettle(command("sync"))

    expect(apis.commandPuts).toHaveLength(1)
    expect(apis.replyEdits[0].content).toContain("Slash commands updated")
    expect(apis.replyEdits[1].content).not.toContain("Slash commands")
  })

  it("posts what changed to the organizer log, saying who ran it", async () => {
    const { apis, sendAndSettle } = setupInteractions(signer, {
      actionNetworkEvents: [upcoming],
      logChannel: LOG_CHANNEL,
    })

    await sendAndSettle(command("sync"))

    const log = [...apis.messages.values()].find((message) =>
      message.content?.includes("**Sync**")
    )
    expect(log?.content).toBe(
      "✅ **Sync** (/sync by <@member-1>): 1 event changed\n• **Chapter meeting** (Wed Dec 9): new, announced"
    )
    expect(log?.allowed_mentions).toEqual({ parse: [] })
  })

  it("doesn't start a second sync while one is running", async () => {
    const { apis, db, sendAndSettle } = setupInteractions(signer, {
      actionNetworkEvents: [upcoming],
    })
    await acquireSyncLock(db, NOW)

    await sendAndSettle(command("sync"))

    expect(apis.replyEdits[0].content).toContain("already running")
    expect(apis.events.size).toBe(0)
  })

  it("still answers and unlocks when it runs out of time", async () => {
    const { apis, db, sendAndSettle } = setupInteractions(signer, {
      actionNetworkEvents: [upcoming],
      logChannel: LOG_CHANNEL,
    })
    // Action Network answers just past the 20 seconds /sync gets.
    vi.stubGlobal("fetch", async (...args: Parameters<typeof fetch>) => {
      if (String(args[0]).includes("actionnetwork.org")) {
        vi.setSystemTime(Date.now() + 21_000)
      }
      return apis.fetch(...args)
    })

    await sendAndSettle(command("sync"))

    expect(apis.replyEdits[0].content).toContain("⏳ Not finished")
    expect(
      [...apis.messages.values()].some((message) =>
        message.content?.includes("**Sync**")
      )
    ).toBe(true)
    expect(await acquireSyncLock(db, new Date())).not.toBeNull()
  })

  it("reports a failed sync instead of going quiet", async () => {
    const { apis, sendAndSettle } = setupInteractions(signer, {
      actionNetworkEvents: [upcoming],
    })
    apis.failActionNetwork(503)

    await sendAndSettle(command("sync"))

    expect(apis.replyEdits[0].content).toContain("❌ Sync failed")
  })
})
