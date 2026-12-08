import type { ChapterEvent } from "@/types"
import { BudgetExhausted, type RequestBudget } from "./budget"
import type { Db } from "./db"
import { createMessage, isRateLimited, snowflakeTime } from "./discord"
import type { StoredEvent } from "./events-store"
import { reminderPayload } from "./payloads"
import {
  loadReminderCandidates,
  saveReminder,
  type ReminderCandidate,
  type ReminderKind,
} from "./reminder-store"
import { localDaysBetween, localHour, POSTING_HOURS } from "./time"

// Eastern hours, as the old bot sent them. A missed run catches up later the
// same day, until posting hours end.
const SCHEDULE: { kind: ReminderKind; daysBefore: number; fromHour: number }[] =
  [
    { kind: "day", daysBefore: 0, fromHour: 7 },
    { kind: "week", daysBefore: 7, fromHour: 8 },
  ]
const LOOKAHEAD_MS = 8 * 86_400_000
// Within a day of the announcement, a reminder would only repeat it.
const FRESH_ANNOUNCEMENT_MS = 86_400_000
// Post, then record it. Never post without room to record.
const REMINDER_REQUESTS = 3

interface RemindersEnv {
  EVENTS_DB?: Db
  DISCORD_GUILD_ID?: string
  EVENTS_CHANNEL_ID?: string
  DISCORD_BOT_TOKEN?: string
}

interface RemindersReport {
  sent: number
  failed: number
  /** Out of requests; the rest go out on a later run the same day. */
  stoppedEarly: boolean
}

const toChapterEvent = (row: StoredEvent): ChapterEvent => ({
  id: row.an_id,
  title: row.title,
  url: row.url,
  location: row.location,
  startsAt: new Date(row.starts_at),
  endsAt: row.ends_at ? new Date(row.ends_at) : null,
  status: "confirmed",
  hidden: false,
})

/** The reminder due for this event now, if any and not already sent. */
const dueReminder = (
  event: ReminderCandidate,
  now: Date
): ReminderKind | null => {
  // Reminders follow the announcement, never stand in for it.
  if (!event.message_id) return null
  const announcedAt = snowflakeTime(event.message_id)
  if (
    announcedAt &&
    now.getTime() - announcedAt.getTime() < FRESH_ANNOUNCEMENT_MS
  ) {
    return null
  }

  const days = localDaysBetween(now, new Date(event.starts_at))
  const hour = localHour(now)
  const sent = event.sent?.split(",") ?? []
  const slot = SCHEDULE.find(
    ({ kind, daysBefore, fromHour }) =>
      days === daysBefore &&
      hour >= fromHour &&
      hour < POSTING_HOURS.until &&
      !sent.includes(kind)
  )
  return slot?.kind ?? null
}

/** Posts the week-before and day-of reminders that are due. Runs hourly. */
const sendReminders = async (
  env: RemindersEnv,
  now: Date,
  budget: RequestBudget
): Promise<RemindersReport | null> => {
  const {
    EVENTS_DB: db,
    DISCORD_GUILD_ID: guildId,
    EVENTS_CHANNEL_ID: channelId,
    DISCORD_BOT_TOKEN: token,
  } = env
  if (!db || !guildId || !channelId || !token) return null

  const report: RemindersReport = { sent: 0, failed: 0, stoppedEarly: false }
  const discord = { token, budget }
  const until = new Date(now.getTime() + LOOKAHEAD_MS)

  for (const event of await loadReminderCandidates(db, now, until)) {
    const kind = dueReminder(event, now)
    if (!kind) continue
    if (!budget.hasRoom(REMINDER_REQUESTS)) {
      report.stoppedEarly = true
      break
    }

    try {
      const payload = reminderPayload(toChapterEvent(event), kind, {
        guildId,
        channelId,
        discordEventId: event.discord_event_id,
        messageId: event.message_id,
      })
      const message = await createMessage(discord, channelId, payload)
      await saveReminder(db, event.an_id, kind, message.id, now)
      report.sent += 1
    } catch (err) {
      if (err instanceof BudgetExhausted || isRateLimited(err)) {
        report.stoppedEarly = true
        break
      }
      report.failed += 1
      const reason = err instanceof Error ? err.message : "Unknown error"
      console.error(`[events-bot] reminder for ${event.title} failed:`, reason)
    }
  }
  return report
}

export { sendReminders, type RemindersEnv, type RemindersReport }
