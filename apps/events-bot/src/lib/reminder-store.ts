import type { Db } from "./db"
import type { StoredEvent } from "./events-store"

type ReminderKind = "week" | "day"

/** A listed event, with the reminders already posted for it. */
interface ReminderCandidate extends StoredEvent {
  /** Comma-separated kinds, or null for none. */
  sent: string | null
}

/** Listed events starting between `from` and `until`, in one query. */
const loadReminderCandidates = async (
  db: Db,
  from: Date,
  until: Date
): Promise<ReminderCandidate[]> => {
  const { results } = await db
    .prepare(
      `SELECT events.*, (
         SELECT group_concat(kind) FROM reminders
         WHERE reminders.an_event_id = events.an_id
       ) AS sent
       FROM events
       WHERE state = 'listed' AND starts_at > ? AND starts_at < ?
       ORDER BY starts_at`
    )
    .bind(from.toISOString(), until.toISOString())
    .all<ReminderCandidate>()
  return results
}

const saveReminder = (
  db: Db,
  eventId: string,
  kind: ReminderKind,
  messageId: string,
  now: Date
) =>
  db
    .prepare(
      `INSERT INTO reminders (an_event_id, kind, message_id, sent_at)
       VALUES (?, ?, ?, ?)`
    )
    .bind(eventId, kind, messageId, now.toISOString())
    .run()

const loadReminderMessages = async (
  db: Db,
  eventId: string
): Promise<string[]> => {
  const { results } = await db
    .prepare("SELECT message_id FROM reminders WHERE an_event_id = ?")
    .bind(eventId)
    .all<{ message_id: string }>()
  return results.map((row) => row.message_id)
}

const deleteReminders = (db: Db, eventId: string) =>
  db.prepare("DELETE FROM reminders WHERE an_event_id = ?").bind(eventId).run()

export {
  deleteReminders,
  loadReminderCandidates,
  loadReminderMessages,
  saveReminder,
  type ReminderCandidate,
  type ReminderKind,
}
