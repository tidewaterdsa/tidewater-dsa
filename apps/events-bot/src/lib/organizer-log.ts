import { getState, setState } from "./bot-state"
import type { RequestBudget } from "./budget"
import type { Db } from "./db"
import {
  createMessage,
  deleteMessage,
  type DiscordContext,
  isNotFound,
} from "./discord"
import { isQuietRun, syncLogPayload } from "./organizer-log-payloads"
import type { SyncOutcome } from "./run-sync"

// Only the latest "nothing changed" post is kept, so 24 a day don't bury the
// ones that need attention.
const QUIET_POST_KEY = "quiet_log_message_id"

interface OrganizerLogEnv {
  EVENTS_DB?: Db
  ORGANIZER_LOG_CHANNEL_ID?: string
  DISCORD_BOT_TOKEN?: string
}

/** Runs after the new post is up, so a failure never leaves the channel without one. */
const replaceQuietPost = async (
  ctx: DiscordContext,
  db: Db,
  channelId: string,
  messageId: string
): Promise<void> => {
  const previous = await getState(db, QUIET_POST_KEY)
  await setState(db, QUIET_POST_KEY, messageId)
  if (!previous) return
  try {
    await deleteMessage(ctx, channelId, previous)
  } catch (err) {
    // Someone deleted it by hand.
    if (!isNotFound(err)) throw err
  }
}

/** Posts each sync's result to the organizer log channel. Never throws. */
const reportToOrganizers = async (
  env: OrganizerLogEnv,
  outcome: SyncOutcome,
  trigger: string,
  budget: RequestBudget
): Promise<void> => {
  const {
    EVENTS_DB: db,
    ORGANIZER_LOG_CHANNEL_ID: channelId,
    DISCORD_BOT_TOKEN: token,
  } = env
  const payload = syncLogPayload(trigger, outcome)
  if (!channelId || !token || !payload) return

  try {
    const ctx = { token, budget }
    const { id } = await createMessage(ctx, channelId, payload)
    if (db && isQuietRun(outcome)) {
      await replaceQuietPost(ctx, db, channelId, id)
    }
  } catch (err) {
    const reason = err instanceof Error ? err.message : "Unknown error"
    console.error("[events-bot] organizer log failed:", reason)
  }
}

export { reportToOrganizers, type OrganizerLogEnv }
