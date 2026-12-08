import {
  ApplicationCommandOptionType,
  ApplicationCommandType,
  InteractionResponseType,
  InteractionType,
  MessageFlags,
  type APIApplicationCommandInteractionDataOption,
  type APIInteraction,
  type APIInteractionResponse,
} from "discord-api-types/v10"
import { createBudget, REPLY_TIME_LIMIT_MS, SUBREQUEST_LIMIT } from "./budget"
import { refreshCommands, syncSummary, type CommandsEnv } from "./commands"
import { withCountedDb } from "./db"
import { editOriginalResponse } from "./discord"
import { loadUpcomingEvents } from "./events-store"
import { startHelp } from "./help"
import { upcomingEventsPayload } from "./payloads"
import {
  cancelRsvp,
  forgetMe,
  myRsvps,
  rsvpChoices,
  startRsvp,
  submitRsvpForm,
  type RsvpContext,
  type RsvpEnv,
} from "./rsvp"
import {
  CANCEL_BUTTON,
  parseCustomId,
  REMOVED_BUTTON,
  RSVP_BUTTON,
  rsvpRemovedUpdate,
  RSVP_FORM,
} from "./rsvp-payloads"
import { reportToOrganizers } from "./organizer-log"
import { logSyncOutcome, runSync } from "./run-sync"

const UPCOMING_LIMIT = 10

interface InteractionsEnv extends RsvpEnv, CommandsEnv {
  DISCORD_PUBLIC_KEY?: string
}

const COMMANDS_UPDATED =
  "🔄 Slash commands updated. If a new one doesn't show up, reload Discord (Ctrl+R)."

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

/** The value of a string option, e.g. /rsvp's event. */
const stringOption = (
  options: APIApplicationCommandInteractionDataOption[] | undefined,
  name: string
): string | null => {
  const option = options?.find((candidate) => candidate.name === name)
  return option?.type === ApplicationCommandOptionType.String
    ? option.value
    : null
}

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
  interactionToken: string,
  userId: string
): Promise<void> => {
  // One budget for everything this run does, database queries included.
  const budget = createBudget(SUBREQUEST_LIMIT, REPLY_TIME_LIMIT_MS)
  const counted = withCountedDb(env, budget)
  // Also picks up commands from a deploy without waiting for the hourly run.
  const commandsUpdated = await refreshCommands(counted, budget)
  const outcome = await runSync(counted, new Date(), budget)
  logSyncOutcome("/sync", outcome)
  const content = [
    syncSummary(outcome),
    commandsUpdated ? COMMANDS_UPDATED : null,
  ]
    .filter((line) => line !== null)
    .join("\n")
  try {
    await editOriginalResponse(
      { token: env.DISCORD_BOT_TOKEN ?? "", budget },
      applicationId,
      interactionToken,
      { content, allowed_mentions: { parse: [] } }
    )
  } catch (err) {
    const reason = err instanceof Error ? err.message : "Unknown error"
    console.error("[events-bot] /sync reply failed:", reason)
  }
  await reportToOrganizers(counted, outcome, `/sync by <@${userId}>`, budget)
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

  const userId = interaction.member?.user.id
  const db = env.EVENTS_DB
  if (!userId || !db) return privateReply("❌ The bot isn't set up yet.")

  const rsvp: RsvpContext = {
    env,
    db,
    userId,
    applicationId: interaction.application_id,
    interactionToken: interaction.token,
    now: new Date(),
    waitUntil: (promise) => ctx.waitUntil(promise),
  }

  if (interaction.type === InteractionType.ApplicationCommandAutocomplete) {
    const typed = stringOption(interaction.data.options, "event") ?? ""
    return reply(await rsvpChoices(db, rsvp.now, typed))
  }

  if (interaction.type === InteractionType.MessageComponent) {
    const id = parseCustomId(interaction.data.custom_id)
    if (id?.kind === RSVP_BUTTON)
      return reply(await startRsvp(rsvp, id.eventId))
    if (id?.kind === CANCEL_BUTTON) return reply(cancelRsvp(rsvp, id.eventId))
    if (id?.kind === REMOVED_BUTTON) {
      return reply({
        type: InteractionResponseType.UpdateMessage,
        data: rsvpRemovedUpdate(
          interaction.message.embeds[0],
          userId,
          rsvp.now
        ),
      })
    }
  }

  if (interaction.type === InteractionType.ModalSubmit) {
    const id = parseCustomId(interaction.data.custom_id)
    if (id?.kind === RSVP_FORM) {
      return reply(await submitRsvpForm(rsvp, id.eventId, interaction.data))
    }
  }

  if (
    interaction.type === InteractionType.ApplicationCommand &&
    interaction.data.type === ApplicationCommandType.ChatInput
  ) {
    const { name, options } = interaction.data
    if (name === "events") return eventsReply(env)
    if (name === "events-help") {
      const { roles = [], permissions = "0" } = interaction.member ?? {}
      return reply(
        startHelp({
          ...rsvp,
          member: { userId, roles, permissions },
        })
      )
    }
    if (name === "myrsvps") return reply(await myRsvps(rsvp))
    if (name === "forgetme") return reply(await forgetMe(rsvp))
    if (name === "rsvp") {
      const eventId = stringOption(options, "event")
      if (eventId) return reply(await startRsvp(rsvp, eventId))
    }
    if (name === "sync") {
      // Discord wants an answer within 3 seconds; the sync takes longer.
      ctx.waitUntil(
        syncAndReport(
          env,
          interaction.application_id,
          interaction.token,
          userId
        )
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
