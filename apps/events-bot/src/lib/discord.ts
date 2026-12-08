import type {
  CommandAccess,
  CommandsBody,
  GuildEvent,
  MessageBody,
  RegisteredCommand,
  ScheduledEventBody,
} from "@/types"
import type { RequestBudget } from "./budget"
import { sleep } from "./time"

const API_BASE = "https://discord.com/api/v10"
// Discord rejects bot requests without this exact shape.
const USER_AGENT = "DiscordBot (https://tidewaterdsa.org, 1)"
const MAX_RETRY_WAIT_SECONDS = 5

/** Passed to every call: the bot's token and this run's request budget. */
interface DiscordContext {
  token: string
  budget: RequestBudget
}

interface DiscordErrorBody {
  code?: number
  message?: string
  retry_after?: number
}

interface Created {
  id: string
}

class DiscordApiError extends Error {
  readonly status: number
  readonly code: number | null

  constructor(status: number, code: number | null, message: string) {
    super(message)
    this.name = "DiscordApiError"
    this.status = status
    this.code = code
  }
}

const isNotFound = <E>(err: E): boolean =>
  err instanceof DiscordApiError && err.status === 404

const isRateLimited = <E>(err: E): boolean =>
  err instanceof DiscordApiError && err.status === 429

const discordFetch = async (
  ctx: DiscordContext,
  method: string,
  path: string,
  body?: object,
  retried = false
): Promise<Response> => {
  ctx.budget.take()
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers: {
      // Interaction webhooks work without it, so it's optional there.
      ...(ctx.token ? { Authorization: `Bot ${ctx.token}` } : {}),
      "User-Agent": USER_AGENT,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (res.ok) return res

  const error = (await res.json().catch(() => ({}))) as DiscordErrorBody
  // Retry a short rate limit once; a long one ends the run.
  const wait = error.retry_after ?? Infinity
  if (res.status === 429 && !retried && wait <= MAX_RETRY_WAIT_SECONDS) {
    await sleep(wait * 1000)
    return discordFetch(ctx, method, path, body, true)
  }
  throw new DiscordApiError(
    res.status,
    error.code ?? null,
    `Discord ${method} ${path} failed with ${res.status}: ${error.message ?? res.statusText}`
  )
}

const discordJson = async <T>(
  ctx: DiscordContext,
  method: string,
  path: string,
  body?: object
): Promise<T> =>
  (await (await discordFetch(ctx, method, path, body)).json()) as T

const listScheduledEvents = (ctx: DiscordContext, guildId: string) =>
  discordJson<GuildEvent[]>(
    ctx,
    "GET",
    `/guilds/${guildId}/scheduled-events?with_user_count=true`
  )

const createScheduledEvent = (
  ctx: DiscordContext,
  guildId: string,
  body: ScheduledEventBody
) =>
  discordJson<Created>(ctx, "POST", `/guilds/${guildId}/scheduled-events`, body)

const editScheduledEvent = async (
  ctx: DiscordContext,
  guildId: string,
  eventId: string,
  body: ScheduledEventBody
): Promise<void> => {
  await discordFetch(
    ctx,
    "PATCH",
    `/guilds/${guildId}/scheduled-events/${eventId}`,
    body
  )
}

const deleteScheduledEvent = async (
  ctx: DiscordContext,
  guildId: string,
  eventId: string
): Promise<void> => {
  await discordFetch(
    ctx,
    "DELETE",
    `/guilds/${guildId}/scheduled-events/${eventId}`
  )
}

const createMessage = (
  ctx: DiscordContext,
  channelId: string,
  body: MessageBody
) => discordJson<Created>(ctx, "POST", `/channels/${channelId}/messages`, body)

const editMessage = async (
  ctx: DiscordContext,
  channelId: string,
  messageId: string,
  body: MessageBody
): Promise<void> => {
  await discordFetch(
    ctx,
    "PATCH",
    `/channels/${channelId}/messages/${messageId}`,
    body
  )
}

const deleteMessage = async (
  ctx: DiscordContext,
  channelId: string,
  messageId: string
): Promise<void> => {
  await discordFetch(
    ctx,
    "DELETE",
    `/channels/${channelId}/messages/${messageId}`
  )
}

/** Replaces the server's commands; unchanged ones keep their permissions. */
const putGuildCommands = (
  ctx: DiscordContext,
  applicationId: string,
  guildId: string,
  body: CommandsBody
) =>
  discordJson<RegisteredCommand[]>(
    ctx,
    "PUT",
    `/applications/${applicationId}/guilds/${guildId}/commands`,
    body
  )

// Only commands an admin has changed under Integrations are listed.
const getCommandAccess = (
  ctx: DiscordContext,
  applicationId: string,
  guildId: string
) =>
  discordJson<CommandAccess[]>(
    ctx,
    "GET",
    `/applications/${applicationId}/guilds/${guildId}/commands/permissions`
  )

/** Fills in a deferred interaction reply. The interaction token lasts 15 minutes. */
const editOriginalResponse = async (
  ctx: DiscordContext,
  applicationId: string,
  interactionToken: string,
  body: MessageBody
): Promise<void> => {
  await discordFetch(
    ctx,
    "PATCH",
    `/webhooks/${applicationId}/${interactionToken}/messages/@original`,
    body
  )
}

export {
  createMessage,
  createScheduledEvent,
  deleteMessage,
  deleteScheduledEvent,
  DiscordApiError,
  editMessage,
  editOriginalResponse,
  editScheduledEvent,
  getCommandAccess,
  isNotFound,
  isRateLimited,
  listScheduledEvents,
  putGuildCommands,
  type DiscordContext,
}
