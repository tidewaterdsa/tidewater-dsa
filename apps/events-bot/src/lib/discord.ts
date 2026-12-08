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
const MAX_ATTEMPTS = 4
// Discord IDs carry their creation time, in milliseconds since 2015.
const DISCORD_EPOCH = 1_420_070_400_000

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

/** When a message or other Discord object was made. Null for anything that isn't an ID. */
const snowflakeTime = (id: string): Date | null =>
  /^\d+$/.test(id) ? new Date(Number(BigInt(id) >> 22n) + DISCORD_EPOCH) : null

const isNotFound = <E>(err: E): boolean =>
  err instanceof DiscordApiError && err.status === 404

const isRateLimited = <E>(err: E): boolean =>
  err instanceof DiscordApiError && err.status === 429

// Interaction tokens are credentials for 15 minutes; keep them out of logs.
const loggable = (path: string): string =>
  path.replace(/^(\/webhooks\/[^/]+\/)[^/]+/, "$1…")

/** Waits out a bucket this call just emptied, so the next call doesn't get a 429. */
const paceAfter = async (ctx: DiscordContext, res: Response) => {
  if (res.headers.get("X-RateLimit-Remaining") !== "0") return
  const waitMs = Number(res.headers.get("X-RateLimit-Reset-After")) * 1000
  if (waitMs > 0 && ctx.budget.canWait(waitMs)) await sleep(waitMs)
}

const discordFetch = async (
  ctx: DiscordContext,
  method: string,
  path: string,
  body?: object,
  attempt = 1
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
  if (res.ok) {
    await paceAfter(ctx, res)
    return res
  }

  const error = (await res.json().catch(() => ({}))) as DiscordErrorBody
  if (res.status === 429) {
    const scope = res.headers.get("X-RateLimit-Scope") ?? "unknown"
    console.warn(
      `[events-bot] Discord rate limit on ${method} ${loggable(path)}: retry after ${error.retry_after}s (${scope} scope)`
    )
    // Wait it out if the run has time; otherwise the run stops and resumes next time.
    const waitMs = (error.retry_after ?? Infinity) * 1000
    if (attempt < MAX_ATTEMPTS && ctx.budget.canWait(waitMs)) {
      await sleep(waitMs)
      return discordFetch(ctx, method, path, body, attempt + 1)
    }
  }
  throw new DiscordApiError(
    res.status,
    error.code ?? null,
    `Discord ${method} ${loggable(path)} failed with ${res.status}: ${error.message ?? res.statusText}`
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
  snowflakeTime,
  type DiscordContext,
}
