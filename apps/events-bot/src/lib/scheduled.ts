import { CRON_TIME_LIMIT_MS } from "./budget"
import { refreshCommands } from "./commands"
import { pruneMembers } from "./rsvp-store"
import { logSyncOutcome, runSync, type SyncEnv } from "./run-sync"

interface ScheduledEnv extends SyncEnv {
  DISCORD_APPLICATION_ID?: string
}

/** Hourly cron. Each step runs even if an earlier one fails. */
const runScheduledTasks = async (
  env: ScheduledEnv,
  scheduledTime: number
): Promise<void> => {
  await refreshCommands(env)

  const now = new Date(scheduledTime)
  logSyncOutcome("hourly", await runSync(env, now, CRON_TIME_LIMIT_MS))

  if (env.EVENTS_DB) {
    await pruneMembers(env.EVENTS_DB, now).catch((err) => {
      const reason = err instanceof Error ? err.message : "Unknown error"
      console.error("[events-bot] pruning members failed:", reason)
    })
  }
}

export { runScheduledTasks, type ScheduledEnv }
