import { acquireSyncLock } from "./bot-state"
import type { RequestBudget } from "./budget"
import type { Db } from "./db"
import { syncEvents, type SyncReport } from "./sync"

interface SyncEnv {
  EVENTS_DB?: Db
  DISCORD_GUILD_ID?: string
  EVENTS_CHANNEL_ID?: string
  DISCORD_BOT_TOKEN?: string
  ACTION_NETWORK_API_KEY?: string
}

type SyncOutcome =
  | { status: "done"; report: SyncReport; requests: number }
  | { status: "busy" }
  | { status: "not-configured"; missing: string[] }
  | { status: "failed"; reason: string }

const SYNC_SETTINGS = [
  "EVENTS_DB",
  "DISCORD_GUILD_ID",
  "EVENTS_CHANNEL_ID",
  "DISCORD_BOT_TOKEN",
  "ACTION_NETWORK_API_KEY",
] as const

/** A locked sync, shared by the hourly cron and `/sync`. Never throws. */
/** `budget` is the whole run's; the sync leaves room for what comes after it. */
const runSync = async (
  env: SyncEnv,
  now: Date,
  budget: RequestBudget
): Promise<SyncOutcome> => {
  const {
    EVENTS_DB: db,
    DISCORD_GUILD_ID: guildId,
    EVENTS_CHANNEL_ID: channelId,
    DISCORD_BOT_TOKEN: token,
    ACTION_NETWORK_API_KEY: apiKey,
  } = env
  if (!db || !guildId || !channelId || !token || !apiKey) {
    const missing = SYNC_SETTINGS.filter((key) => !env[key])
    return { status: "not-configured", missing }
  }

  try {
    const release = await acquireSyncLock(db, now)
    if (!release) return { status: "busy" }

    try {
      const report = await syncEvents({
        db,
        token,
        apiKey,
        budget,
        guildId,
        channelId,
        now,
      })
      return { status: "done", report, requests: budget.used }
    } finally {
      await release()
    }
  } catch (err) {
    const reason = err instanceof Error ? err.message : "Unknown error"
    return { status: "failed", reason }
  }
}

/** One log line per sync, so runs are easy to find in the Worker logs. */
const logSyncOutcome = (trigger: string, outcome: SyncOutcome): void => {
  const prefix = `[events-bot] ${trigger} sync`
  if (outcome.status === "done") {
    const { report, requests } = outcome
    // Titles and reasons go to the organizer log; the Worker log gets counts.
    const summary = {
      ...report,
      changes: report.changes.length,
      failures: report.failures.length,
      requests,
    }
    console.log(`${prefix}:`, JSON.stringify(summary))
  } else if (outcome.status === "busy") {
    console.log(`${prefix} skipped: another sync is running`)
  } else if (outcome.status === "not-configured") {
    console.error(
      `${prefix} skipped: missing ${outcome.missing.join(", ")}. See apps/events-bot/README.md.`
    )
  } else {
    console.error(`${prefix} failed:`, outcome.reason)
  }
}

export { logSyncOutcome, runSync, type SyncEnv, type SyncOutcome }
