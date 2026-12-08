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
import { saveEvent, type StoredEvent } from "@/lib/events-store"
import { handleInteraction, type InteractionsEnv } from "@/lib/interactions"
import type { ActionNetworkEvent } from "@/types"
import { createFakeApis } from "./support/fake-apis"
import { createTestDb } from "./support/test-db"

const GUILD = "guild-1"
const CHANNEL = "channel-1"
// Noon Eastern.
const NOW = new Date("2026-12-07T17:00:00Z")

interface TestInteraction {
  type: number
  guild_id?: string
  application_id?: string
  token?: string
  data?: { name: string }
}

let keys: CryptoKeyPair
let otherKeys: CryptoKeyPair
let publicKeyHex: string

const toHex = (bytes: ArrayBuffer): string => Buffer.from(bytes).toString("hex")

const generateKeys = async (): Promise<CryptoKeyPair> =>
  (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair

/** Signs the way Discord does: Ed25519 over timestamp + body. */
const signedRequest = async (
  interaction: TestInteraction,
  signingKey: CryptoKey
): Promise<Request> => {
  const body = JSON.stringify(interaction)
  const timestamp = String(Math.floor(NOW.getTime() / 1000))
  const signature = await crypto.subtle.sign(
    "Ed25519",
    signingKey,
    new TextEncoder().encode(timestamp + body)
  )
  return new Request("https://bot.test/interactions", {
    method: "POST",
    body,
    headers: {
      "X-Signature-Ed25519": toHex(signature),
      "X-Signature-Timestamp": timestamp,
    },
  })
}

const command = (name: string, guildId = GUILD): TestInteraction => ({
  type: 2,
  guild_id: guildId,
  application_id: "app-1",
  token: "interaction-token",
  data: { name },
})

const storedEvent = (overrides: Partial<StoredEvent>): StoredEvent => ({
  an_id: "an-1",
  title: "Chapter meeting",
  url: "https://actionnetwork.org/events/chapter-meeting",
  location: null,
  starts_at: "2026-12-10T00:00:00.000Z",
  ends_at: null,
  state: "listed",
  discord_event_id: "event-1",
  event_fingerprint: null,
  message_id: "msg-1",
  message_fingerprint: null,
  updated_at: NOW.toISOString(),
  ...overrides,
})

const setup = (actionNetworkEvents: ActionNetworkEvent[] = []) => {
  const apis = createFakeApis(actionNetworkEvents)
  vi.stubGlobal("fetch", apis.fetch)
  const db = createTestDb()
  const pending: Promise<void>[] = []

  const env: InteractionsEnv = {
    EVENTS_DB: db,
    DISCORD_PUBLIC_KEY: publicKeyHex,
    DISCORD_GUILD_ID: GUILD,
    EVENTS_CHANNEL_ID: CHANNEL,
    DISCORD_BOT_TOKEN: "bot-token",
    ACTION_NETWORK_API_KEY: "an-key",
  }
  const ctx = {
    waitUntil: (promise: Promise<void>) => {
      pending.push(promise)
    },
  }

  const send = async (
    interaction: TestInteraction,
    signingKey = keys.privateKey
  ) => handleInteraction(await signedRequest(interaction, signingKey), env, ctx)

  return { apis, db, send, settle: () => Promise.all(pending) }
}

beforeAll(async () => {
  keys = await generateKeys()
  otherKeys = await generateKeys()
  publicKeyHex = toHex(await crypto.subtle.exportKey("raw", keys.publicKey))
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
    const { send } = setup()

    const res = await send({ type: 1 }, otherKeys.privateKey)
    expect(res.status).toBe(401)
  })

  it("answers Discord's ping", async () => {
    const { send } = setup()

    const res = await send({ type: 1 })
    expect(await res.json()).toEqual({ type: 1 })
  })

  it("ignores commands from other servers", async () => {
    const { send } = setup()

    const res = await send(command("events", "someone-elses-server"))
    const body = await res.json()
    expect(body.data.content).toContain(
      "only works in the Tidewater DSA server"
    )
    expect(body.data.flags).toBe(64)
  })
})

describe("/events", () => {
  it("lists upcoming events privately, with links to their posts", async () => {
    const { db, send } = setup()
    await saveEvent(db, storedEvent({}))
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

    const res = await send(command("events"))
    const body = await res.json()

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
    const { send } = setup()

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
    const { apis, send, settle } = setup([upcoming])

    const body = await (await send(command("sync"))).json()
    expect(body).toEqual({ type: 5, data: { flags: 64 } })

    await settle()
    expect(apis.replyEdits[0].content).toBe(
      "✅ Sync complete: 1 new, 1 announced."
    )
    expect(apis.events.size).toBe(1)
  })

  it("doesn't start a second sync while one is running", async () => {
    const { apis, db, send, settle } = setup([upcoming])
    await acquireSyncLock(db, NOW)

    await send(command("sync"))
    await settle()

    expect(apis.replyEdits[0].content).toContain("already running")
    expect(apis.events.size).toBe(0)
  })

  it("reports a failed sync instead of going quiet", async () => {
    const { apis, send, settle } = setup([upcoming])
    apis.failActionNetwork(503)

    await send(command("sync"))
    await settle()

    expect(apis.replyEdits[0].content).toContain("❌ Sync failed")
  })
})
