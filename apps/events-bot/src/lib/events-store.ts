import type { UpcomingEvent } from "@/types"
import type { Db } from "./db"

const PRUNE_AFTER_DAYS = 30

type EventState = "listed" | "cancelled" | "removed"

interface StoredEvent {
  an_id: string
  title: string
  url: string | null
  location: string | null
  starts_at: string
  ends_at: string | null
  state: EventState
  discord_event_id: string | null
  event_fingerprint: string | null
  message_id: string | null
  message_fingerprint: string | null
  updated_at: string
}

const loadEvents = async (db: Db): Promise<Map<string, StoredEvent>> => {
  const { results } = await db
    .prepare("SELECT * FROM events")
    .all<StoredEvent>()
  return new Map(results.map((row) => [row.an_id, row]))
}

/** Listed events that haven't started yet, soonest first. */
const loadUpcomingEvents = async (
  db: Db,
  now: Date,
  limit: number
): Promise<UpcomingEvent[]> => {
  const { results } = await db
    .prepare(
      `SELECT title, url, starts_at, message_id FROM events
       WHERE state = 'listed' AND starts_at > ?
       ORDER BY starts_at LIMIT ?`
    )
    .bind(now.toISOString(), limit)
    .all<Pick<StoredEvent, "title" | "url" | "starts_at" | "message_id">>()

  return results.map((row) => ({
    title: row.title,
    url: row.url,
    startsAt: new Date(row.starts_at),
    messageId: row.message_id,
  }))
}

const saveEvent = (db: Db, row: StoredEvent) =>
  db
    .prepare(
      `INSERT INTO events (
         an_id, title, url, location, starts_at, ends_at, state,
         discord_event_id, event_fingerprint, message_id, message_fingerprint,
         updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (an_id) DO UPDATE SET
         title = excluded.title,
         url = excluded.url,
         location = excluded.location,
         starts_at = excluded.starts_at,
         ends_at = excluded.ends_at,
         state = excluded.state,
         discord_event_id = excluded.discord_event_id,
         event_fingerprint = excluded.event_fingerprint,
         message_id = excluded.message_id,
         message_fingerprint = excluded.message_fingerprint,
         updated_at = excluded.updated_at`
    )
    .bind(
      row.an_id,
      row.title,
      row.url,
      row.location,
      row.starts_at,
      row.ends_at,
      row.state,
      row.discord_event_id,
      row.event_fingerprint,
      row.message_id,
      row.message_fingerprint,
      row.updated_at
    )
    .run()

/** Discord archives finished events itself; this just stops the table growing. */
const pruneEvents = (db: Db, now: Date) => {
  const cutoff = new Date(now.getTime() - PRUNE_AFTER_DAYS * 86_400_000)
  return db
    .prepare("DELETE FROM events WHERE COALESCE(ends_at, starts_at) < ?")
    .bind(cutoff.toISOString())
    .run()
}

export {
  loadEvents,
  loadUpcomingEvents,
  pruneEvents,
  saveEvent,
  type EventState,
  type StoredEvent,
}
