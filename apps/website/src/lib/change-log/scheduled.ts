import { writeCheckpoint } from "./checkpoint"
import { notifyDiscord } from "./discord"
import { snapshotMembers } from "./members"
import { reconcileDocuments } from "./reconcile"

interface ScheduledEnv {
  CHANGE_LOG_DB?: D1Database
  CHANGE_LOG_SANITY_TOKEN?: string
  CHANGE_LOG_DISCORD_WEBHOOK_URL?: string
  CACHE?: KVNamespace
  ENVIRONMENT?: string
}

/** Hourly cron. Each step runs even if an earlier one fails. */
const runScheduledChecks = async (
  env: ScheduledEnv,
  scheduledTime: number
): Promise<void> => {
  const db = env.CHANGE_LOG_DB
  if (!db) {
    console.warn(
      "[change-log] CHANGE_LOG_DB is not bound; skipping scheduled checks"
    )
    return
  }

  const token = env.CHANGE_LOG_SANITY_TOKEN
  const needsToken = (step: (t: string) => Promise<void>) => () =>
    token
      ? step(token)
      : Promise.reject(new Error("CHANGE_LOG_SANITY_TOKEN is not set"))

  const steps: [string, () => Promise<void>][] = [
    [
      "missed-change check",
      needsToken((t) => reconcileDocuments(env, db, t, scheduledTime)),
    ],
    ["member snapshot", needsToken((t) => snapshotMembers(env, db, t))],
    ["checkpoint", () => writeCheckpoint(env, db, scheduledTime)],
  ]

  const failures: string[] = []
  for (const [name, step] of steps) {
    try {
      await step()
    } catch (err) {
      const reason = err instanceof Error ? err.message : "Unknown error"
      console.error(`[change-log] ${name} failed:`, reason)
      failures.push(`• ${name}: ${reason}`)
    }
  }

  if (failures.length > 0) {
    await notifyDiscord(
      env,
      `⚠️ Change log hourly check failed\n${failures.join("\n")}`
    )
  }
}

export { runScheduledChecks, type ScheduledEnv }
