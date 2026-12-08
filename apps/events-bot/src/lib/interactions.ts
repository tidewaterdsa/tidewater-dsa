import {
  InteractionResponseType,
  InteractionType,
  MessageFlags,
  type APIInteraction,
  type APIInteractionResponse,
} from "discord-api-types/v10"
import { createBudget } from "./budget"
import { syncSummary } from "./commands"
import { editOriginalResponse } from "./discord"
import { loadUpcomingEvents } from "./events-store"
import { upcomingEventsPayload } from "./payloads"
import { logSyncOutcome, runSync, type SyncEnv } from "./run-sync"

const UPCOMING_LIMIT = 10

interface InteractionsEnv extends SyncEnv {
  DISCORD_PUBLIC_KEY?: string
}

interface WaitUntil {
  waitUntil(promise: Promise<void>): void
}

const hexToBytes = (hex: string) => {
  const bytes = new Uint8Array(hex.length / 2)
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  }
  return bytes
}

// Discord also sends deliberately bad signatures and expects a 401 back.
const verifySignature = async (
  publicKey: string,
  signature: string,
  timestamp: string,
  body: string
): Promise<boolean> => {
  try {
    const key = await crypto.subtle.importKey(
      "raw",
      hexToBytes(publicKey),
      { name: "Ed25519" },
      false,
      ["verify"]
    )
    return await crypto.subtle.verify(
      "Ed25519",
      key,
      hexToBytes(signature),
      new TextEncoder().encode(timestamp + body)
    )
  } catch {
    return false
  }
}

const reply = (body: APIInteractionResponse): Response => Response.json(body)

const privateReply = (content: string): Response =>
  reply({
    type: InteractionResponseType.ChannelMessageWithSource,
    data: {
      content,
      flags: MessageFlags.Ephemeral,
      allowed_mentions: { parse: [] },
    },
  })

const eventsReply = async (env: InteractionsEnv): Promise<Response> => {
  const {
    EVENTS_DB: db,
    DISCORD_GUILD_ID: guildId,
    EVENTS_CHANNEL_ID: channelId,
  } = env
  if (!db || !guildId || !channelId)
    return privateReply("❌ The bot isn't set up yet.")

  const events = await loadUpcomingEvents(db, new Date(), UPCOMING_LIMIT)
  const { content, embeds, allowed_mentions } = upcomingEventsPayload(
    events,
    guildId,
    channelId
  )
  return reply({
    type: InteractionResponseType.ChannelMessageWithSource,
    data: { content, embeds, allowed_mentions, flags: MessageFlags.Ephemeral },
  })
}

const syncAndReport = async (
  env: InteractionsEnv,
  applicationId: string,
  interactionToken: string
): Promise<void> => {
  const outcome = await runSync(env, new Date())
  logSyncOutcome("/sync", outcome)
  try {
    await editOriginalResponse(
      { token: env.DISCORD_BOT_TOKEN ?? "", budget: createBudget(2) },
      applicationId,
      interactionToken,
      { content: syncSummary(outcome), allowed_mentions: { parse: [] } }
    )
  } catch (err) {
    const reason = err instanceof Error ? err.message : "Unknown error"
    console.error("[events-bot] /sync reply failed:", reason)
  }
}

/** Handles everything Discord posts to the Interactions Endpoint URL. */
const handleInteraction = async (
  request: Request,
  env: InteractionsEnv,
  ctx: WaitUntil
): Promise<Response> => {
  const signature = request.headers.get("X-Signature-Ed25519")
  const timestamp = request.headers.get("X-Signature-Timestamp")
  const body = await request.text()
  const valid =
    env.DISCORD_PUBLIC_KEY &&
    signature &&
    timestamp &&
    (await verifySignature(env.DISCORD_PUBLIC_KEY, signature, timestamp, body))
  if (!valid) return new Response("Invalid request signature", { status: 401 })

  const interaction = JSON.parse(body) as APIInteraction
  if (interaction.type === InteractionType.Ping) {
    return reply({ type: InteractionResponseType.Pong })
  }

  // The app is private, but a stray install still shouldn't act elsewhere.
  if (interaction.guild_id !== env.DISCORD_GUILD_ID) {
    return privateReply("This bot only works in the Tidewater DSA server.")
  }

  if (interaction.type === InteractionType.ApplicationCommand) {
    if (interaction.data.name === "events") return eventsReply(env)
    if (interaction.data.name === "sync") {
      // Discord wants an answer within 3 seconds; the sync takes longer.
      ctx.waitUntil(
        syncAndReport(env, interaction.application_id, interaction.token)
      )
      return reply({
        type: InteractionResponseType.DeferredChannelMessageWithSource,
        data: { flags: MessageFlags.Ephemeral },
      })
    }
  }

  return privateReply("That command isn't available.")
}

export { handleInteraction, type InteractionsEnv }
