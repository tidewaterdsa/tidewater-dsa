import type { UpcomingEvent } from "@/types"
import type { Db } from "./db"

const FORGET_UNUSED_AFTER_DAYS = 365

interface MemberRow {
  discord_id: string
  an_person_id: string
  remembered_at: string
  last_used_at: string
}

interface RsvpRow {
  discord_id: string
  an_event_id: string
  an_person_id: string | null
  an_attendance_id: string | null
  created_at: string
}

interface UpcomingRow {
  an_id: string
  title: string
  url: string | null
  starts_at: string
  message_id: string | null
}

const findMember = (db: Db, discordId: string) =>
  db
    .prepare("SELECT * FROM members WHERE discord_id = ?")
    .bind(discordId)
    .first<MemberRow>()

const rememberMember = (
  db: Db,
  discordId: string,
  personId: string,
  now: Date
) =>
  db
    .prepare(
      `INSERT INTO members (discord_id, an_person_id, remembered_at, last_used_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (discord_id) DO UPDATE SET
         an_person_id = excluded.an_person_id,
         last_used_at = excluded.last_used_at`
    )
    .bind(discordId, personId, now.toISOString(), now.toISOString())
    .run()

const touchMember = (db: Db, discordId: string, now: Date) =>
  db
    .prepare("UPDATE members SET last_used_at = ? WHERE discord_id = ?")
    .bind(now.toISOString(), discordId)
    .run()

const findRsvp = (db: Db, discordId: string, eventId: string) =>
  db
    .prepare("SELECT * FROM rsvps WHERE discord_id = ? AND an_event_id = ?")
    .bind(discordId, eventId)
    .first<RsvpRow>()

const saveRsvp = (db: Db, row: RsvpRow) =>
  db
    .prepare(
      `INSERT INTO rsvps (discord_id, an_event_id, an_person_id, an_attendance_id, created_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (discord_id, an_event_id) DO UPDATE SET
         an_person_id = excluded.an_person_id,
         an_attendance_id = excluded.an_attendance_id`
    )
    .bind(
      row.discord_id,
      row.an_event_id,
      row.an_person_id,
      row.an_attendance_id,
      row.created_at
    )
    .run()

/** Removes the RSVP and returns what it was, or null if there wasn't one. */
const deleteRsvp = async (
  db: Db,
  discordId: string,
  eventId: string
): Promise<RsvpRow | null> => {
  const row = await findRsvp(db, discordId, eventId)
  if (row) {
    await db
      .prepare("DELETE FROM rsvps WHERE discord_id = ? AND an_event_id = ?")
      .bind(discordId, eventId)
      .run()
  }
  return row
}

/** A member's RSVPs to listed events that haven't started, soonest first. */
const loadMemberRsvps = async (
  db: Db,
  discordId: string,
  now: Date
): Promise<UpcomingEvent[]> => {
  const { results } = await db
    .prepare(
      `SELECT e.an_id, e.title, e.url, e.starts_at, e.message_id
       FROM rsvps r JOIN events e ON e.an_id = r.an_event_id
       WHERE r.discord_id = ? AND e.state = 'listed' AND e.starts_at > ?
       ORDER BY e.starts_at`
    )
    .bind(discordId, now.toISOString())
    .all<UpcomingRow>()

  return results.map((row) => ({
    id: row.an_id,
    title: row.title,
    url: row.url,
    startsAt: new Date(row.starts_at),
    messageId: row.message_id,
  }))
}

/** For /forgetme. Returns how many RSVPs it dropped and whether one-click was on. */
const forgetMember = async (
  db: Db,
  discordId: string
): Promise<{ wasRemembered: boolean; rsvps: number }> => {
  const member = await db
    .prepare("DELETE FROM members WHERE discord_id = ?")
    .bind(discordId)
    .run()
  const rsvps = await db
    .prepare("DELETE FROM rsvps WHERE discord_id = ?")
    .bind(discordId)
    .run()
  return { wasRemembered: member.meta.changes > 0, rsvps: rsvps.meta.changes }
}

/** One-click RSVP lapses after a year without use. */
const pruneMembers = (db: Db, now: Date) => {
  const cutoff = new Date(now.getTime() - FORGET_UNUSED_AFTER_DAYS * 86_400_000)
  return db
    .prepare("DELETE FROM members WHERE last_used_at < ?")
    .bind(cutoff.toISOString())
    .run()
}

export {
  deleteRsvp,
  findMember,
  findRsvp,
  forgetMember,
  loadMemberRsvps,
  pruneMembers,
  rememberMember,
  saveRsvp,
  touchMember,
  type MemberRow,
  type RsvpRow,
}
