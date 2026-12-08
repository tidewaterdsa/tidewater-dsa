import { vi } from "vitest"
import type { StoredEvent } from "@/lib/events-store"
import { handleInteraction, type InteractionsEnv } from "@/lib/interactions"
import type { ActionNetworkEvent } from "@/types"
import { GUILD, type createDiscordSigner } from "./discord-requests"
import { createFakeApis } from "./fake-apis"
import { createTestDb } from "./test-db"

const CHANNEL = "channel-1"
const LOG_CHANNEL = "log-channel-1"
// Noon Eastern, a few days before the default event.
const NOW = new Date("2026-12-07T17:00:00Z")

type Signer = Awaited<ReturnType<typeof createDiscordSigner>>

interface HarnessOptions {
  actionNetworkEvents?: ActionNetworkEvent[]
  /** Only "production" sends RSVPs to Action Network. */
  environment?: string
  logChannel?: string
  organizerRole?: string
}

const storedEvent = (overrides: Partial<StoredEvent> = {}): StoredEvent => ({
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

/** A signed-request harness over fake APIs and an in-memory database. */
const setupInteractions = (
  signer: Signer,
  {
    actionNetworkEvents = [],
    environment = "production",
    logChannel,
    organizerRole,
  }: HarnessOptions = {}
) => {
  const apis = createFakeApis(actionNetworkEvents)
  vi.stubGlobal("fetch", apis.fetch)
  const db = createTestDb()
  const pending: Promise<void>[] = []

  const env: InteractionsEnv = {
    EVENTS_DB: db,
    ENVIRONMENT: environment,
    DISCORD_PUBLIC_KEY: signer.publicKey,
    DISCORD_APPLICATION_ID: "app-1",
    DISCORD_GUILD_ID: GUILD,
    EVENTS_CHANNEL_ID: CHANNEL,
    ORGANIZER_LOG_CHANNEL_ID: logChannel,
    ORGANIZER_ROLE_ID: organizerRole,
    DISCORD_BOT_TOKEN: "bot-token",
    ACTION_NETWORK_API_KEY: "an-key",
  }
  const ctx = {
    waitUntil: (promise: Promise<void>) => {
      pending.push(promise)
    },
  }

  const send = async (interaction: object) =>
    handleInteraction(await signer.signed(interaction), env, ctx)

  /** Sends, waits for any background work, and returns the JSON reply. */
  const sendAndSettle = async (interaction: object) => {
    const body = await (await send(interaction)).json()
    await Promise.all(pending)
    return body
  }

  return { apis, db, env, ctx, send, sendAndSettle }
}

export { CHANNEL, LOG_CHANNEL, NOW, setupInteractions, storedEvent }
