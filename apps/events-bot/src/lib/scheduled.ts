import { createBudget, CRON_TIME_LIMIT_MS, SUBREQUEST_LIMIT } from "./budget"
import { refreshCommands } from "./commands"
import { withCountedDb } from "./db"
import { reportToOrganizers, type OrganizerLogEnv } from "./organizer-log"
import { sendReminders, type RemindersEnv } from "./reminders"
import { pruneMembers } from "./rsvp-store"
import { logSyncOutcome, runSync, type SyncEnv } from "./run-sync"

interface ScheduledEnv extends SyncEnv, RemindersEnv, OrganizerLogEnv {
  DISCORD_APPLICATION_ID?: string
}

/** Hourly cron. Each step runs even if an earlier one fails. */
const runScheduledTasks = async (
  env: ScheduledEnv,
  scheduledTime: number
): Promise<void> => {
  const now = new Date(scheduledTime)
  // Cloudflare caps one run's requests and queries together, so they share one budget.
  const budget = createBudget(SUBREQUEST_LIMIT, CRON_TIME_LIMIT_MS)
  const counted = withCountedDb(env, budget)

  await refreshCommands(counted, budget)

  // Before the sync, so a busy sync can't crowd them out.
  try {
    const reminders = await sendReminders(counted, now, budget)
    if (reminders && (reminders.sent > 0 || reminders.failed > 0)) {
      console.log("[events-bot] reminders:", JSON.stringify(reminders))
    }
  } catch (err) {
    const reason = err instanceof Error ? err.message : "Unknown error"
    console.error("[events-bot] reminders failed:", reason)
  }

  const outcome = await runSync(counted, now, budget)
  logSyncOutcome("hourly", outcome)
  await reportToOrganizers(counted, outcome, "hourly run", budget)

  if (counted.EVENTS_DB) {
    await pruneMembers(counted.EVENTS_DB, now).catch((err) => {
      const reason = err instanceof Error ? err.message : "Unknown error"
      console.error("[events-bot] pruning members failed:", reason)
    })
  }
}

export { runScheduledTasks, type ScheduledEnv }
