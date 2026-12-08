import { registerCommands } from "./commands"
import { logSyncOutcome, runSync, type SyncEnv } from "./run-sync"

interface ScheduledEnv extends SyncEnv {
  DISCORD_APPLICATION_ID?: string
}

/** Hourly cron. The sync runs even if command registration fails. */
const runScheduledTasks = async (
  env: ScheduledEnv,
  scheduledTime: number
): Promise<void> => {
  try {
    if ((await registerCommands(env)) === "registered") {
      console.log("[events-bot] slash commands registered")
    }
  } catch (err) {
    const reason = err instanceof Error ? err.message : "Unknown error"
    console.error("[events-bot] command registration failed:", reason)
  }

  logSyncOutcome("hourly", await runSync(env, new Date(scheduledTime)))
}

export { runScheduledTasks, type ScheduledEnv }
