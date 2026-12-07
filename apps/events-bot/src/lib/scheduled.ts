import { createBudget, SYNC_REQUEST_LIMIT } from "./budget"
import { syncEvents } from "./sync"

interface ScheduledEnv {
  EVENTS_DB?: D1Database
  DISCORD_GUILD_ID?: string
  EVENTS_CHANNEL_ID?: string
  DISCORD_BOT_TOKEN?: string
  ACTION_NETWORK_API_KEY?: string
}

const REQUIRED_SETTINGS = [
  "DISCORD_GUILD_ID",
  "EVENTS_CHANNEL_ID",
  "DISCORD_BOT_TOKEN",
  "ACTION_NETWORK_API_KEY",
] as const

/** Hourly cron. */
const runScheduledSync = async (
  env: ScheduledEnv,
  scheduledTime: number
): Promise<void> => {
  const db = env.EVENTS_DB
  if (!db) {
    console.warn("[events-bot] EVENTS_DB is not bound; skipping sync")
    return
  }

  const {
    DISCORD_GUILD_ID: guildId,
    EVENTS_CHANNEL_ID: channelId,
    DISCORD_BOT_TOKEN: token,
    ACTION_NETWORK_API_KEY: apiKey,
  } = env
  if (!guildId || !channelId || !token || !apiKey) {
    const missing = REQUIRED_SETTINGS.filter((key) => !env[key])
    console.error(
      `[events-bot] Not configured, missing ${missing.join(", ")}. See apps/events-bot/README.md.`
    )
    return
  }

  const budget = createBudget(SYNC_REQUEST_LIMIT)
  try {
    const report = await syncEvents({
      db,
      token,
      apiKey,
      budget,
      guildId,
      channelId,
      now: new Date(scheduledTime),
    })
    console.log(
      "[events-bot] sync:",
      JSON.stringify({ ...report, requests: budget.used })
    )
  } catch (err) {
    const reason = err instanceof Error ? err.message : "Unknown error"
    console.error("[events-bot] sync failed:", reason)
  }
}

export { runScheduledSync, type ScheduledEnv }
