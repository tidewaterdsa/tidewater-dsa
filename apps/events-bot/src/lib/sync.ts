import type { ChapterEvent, GuildEvent } from "@/types"
import { fetchActionNetworkEvents } from "./action-network"
import { BudgetExhausted, type RequestBudget } from "./budget"
import type { Db } from "./db"
import {
  createMessage,
  createScheduledEvent,
  deleteMessage,
  deleteScheduledEvent,
  editMessage,
  editScheduledEvent,
  isNotFound,
  isRateLimited,
  listScheduledEvents,
  type DiscordContext,
} from "./discord"
import {
  loadEvents,
  pruneEvents,
  saveEvent,
  type EventState,
  type StoredEvent,
} from "./events-store"
import { fingerprint } from "./fingerprint"
import { deleteReminders, loadReminderMessages } from "./reminder-store"
import {
  announcementPayload,
  cancelledAnnouncementPayload,
  scheduledEventPayload,
  type PostLinks,
} from "./payloads"
import { endOrDefault, isPostingHour } from "./time"

// How far back to ask Action Network for events. Covers multi-day events.
const LOOKBACK_MS = 7 * 86_400_000
// The most one event can take: create, post and edit, each saved, plus a retry
// or two. An event is only started with this much left, so a post is never
// made without being recorded.
const EVENT_REQUESTS = 10
// Left over for after the loop: pruning, releasing the lock, the organizer
// log and the /sync reply.
const CLOSING_REQUESTS = 10

interface SyncOptions {
  db: Db
  token: string
  apiKey: string
  /** Shared by Action Network and Discord calls. */
  budget: RequestBudget
  guildId: string
  channelId: string
  now: Date
}

/** Everything a step needs, built once per run. */
interface RunContext {
  db: Db
  discord: DiscordContext
  guildId: string
  channelId: string
  now: Date
  report: SyncReport
}

type SyncAction =
  | "new"
  | "taken over"
  | "announced"
  | "updated"
  | "old copies deleted"
  | "cancelled"
  | "taken down"

/** One event's changes this run, for the organizer log. */
interface SyncChange {
  eventId: string
  title: string
  startsAt: Date
  actions: SyncAction[]
}

interface SyncFailure {
  eventId: string
  title: string
  reason: string
}

interface SyncReport {
  /** Discord events the bot made. */
  created: number
  /** Existing Discord events it took over, keeping their Interested lists. */
  adopted: number
  posted: number
  updated: number
  cancelled: number
  removed: number
  duplicatesDeleted: number
  failed: number
  /** Out of requests or rate limited; the next run picks up the rest. */
  stoppedEarly: boolean
  changes: SyncChange[]
  failures: SyncFailure[]
}

const emptyReport = (): SyncReport => ({
  created: 0,
  adopted: 0,
  posted: 0,
  updated: 0,
  cancelled: 0,
  removed: 0,
  duplicatesDeleted: 0,
  failed: 0,
  stoppedEarly: false,
  changes: [],
  failures: [],
})

/** Records what happened to an event, once per action. */
const noteChange = (
  report: SyncReport,
  event: { id: string; title: string; startsAt: Date },
  action: SyncAction
): void => {
  let change = report.changes.find((entry) => entry.eventId === event.id)
  if (!change) {
    change = {
      eventId: event.id,
      title: event.title,
      startsAt: event.startsAt,
      actions: [],
    }
    report.changes.push(change)
  }
  if (!change.actions.includes(action)) change.actions.push(action)
}

const needRoomForEvent = (budget: RequestBudget): void => {
  if (!budget.hasRoom(EVENT_REQUESTS + CLOSING_REQUESTS)) {
    throw new BudgetExhausted("Not enough requests left for another event")
  }
}

const endsRunEarly = <E>(err: E): boolean =>
  err instanceof BudgetExhausted || isRateLimited(err)

const hasEnded = (startsAt: Date, endsAt: Date | null, now: Date): boolean =>
  endOrDefault(startsAt, endsAt) <= now

/** What Action Network says the event should look like in Discord. */
const targetState = (event: ChapterEvent | undefined): EventState => {
  if (!event || event.hidden) return "removed"
  if (event.status === "cancelled") return "cancelled"
  return event.status === "confirmed" ? "listed" : "removed"
}

const escapeRegExp = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/** Copies made by the old bot or by hand link the Action Network page. */
const linksToPage = (guildEvent: GuildEvent, url: string): boolean => {
  // So /events/meeting doesn't also match /events/meeting-2.
  const pattern = new RegExp(`${escapeRegExp(url)}(?![\\w-])`)
  const location =
    guildEvent.entity_metadata && "location" in guildEvent.entity_metadata
      ? guildEvent.entity_metadata.location
      : undefined
  return (
    pattern.test(guildEvent.description ?? "") || pattern.test(location ?? "")
  )
}

const linksFor = (run: RunContext, row: StoredEvent): PostLinks => ({
  guildId: run.guildId,
  channelId: run.channelId,
  discordEventId: row.discord_event_id,
  messageId: row.message_id,
})

const toRow = (
  event: ChapterEvent,
  existing: StoredEvent | undefined,
  now: Date
): StoredEvent => ({
  an_id: event.id,
  title: event.title,
  url: event.url,
  location: event.location,
  starts_at: event.startsAt.toISOString(),
  ends_at: event.endsAt?.toISOString() ?? null,
  state: "listed",
  discord_event_id: existing?.discord_event_id ?? null,
  event_fingerprint: existing?.event_fingerprint ?? null,
  message_id: existing?.message_id ?? null,
  message_fingerprint: existing?.message_fingerprint ?? null,
  updated_at: now.toISOString(),
})

/** Ignores updated_at, which changes every run. */
const hasChanged = (row: StoredEvent, saved: StoredEvent): boolean =>
  (Object.keys(row) as (keyof StoredEvent)[]).some(
    (key) => key !== "updated_at" && row[key] !== saved[key]
  )

const ignoreNotFound = async (request: Promise<void>): Promise<void> => {
  try {
    await request
  } catch (err) {
    if (!isNotFound(err)) throw err
  }
}

const takeDown = async (
  run: RunContext,
  row: StoredEvent,
  target: "cancelled" | "removed",
  event: ChapterEvent | undefined
): Promise<void> => {
  const { db, discord, guildId, channelId, now } = run
  const save = () => saveEvent(db, { ...row, updated_at: now.toISOString() })

  // "Happening today" for a cancelled event would mislead.
  for (const messageId of await loadReminderMessages(db, row.an_id)) {
    await ignoreNotFound(deleteMessage(discord, channelId, messageId))
  }
  await deleteReminders(db, row.an_id)

  if (row.discord_event_id) {
    await ignoreNotFound(
      deleteScheduledEvent(discord, guildId, row.discord_event_id)
    )
    row.discord_event_id = null
    row.event_fingerprint = null
    await save()
  }

  if (row.message_id && target === "cancelled" && event) {
    // Edit rather than delete, so the post shows it's cancelled.
    const payload = cancelledAnnouncementPayload(event)
    const print = await fingerprint(payload)
    if (print !== row.message_fingerprint) {
      try {
        await editMessage(discord, channelId, row.message_id, payload)
        row.message_fingerprint = print
      } catch (err) {
        if (!isNotFound(err)) throw err
        row.message_id = null
        row.message_fingerprint = null
      }
    }
  } else if (row.message_id) {
    await ignoreNotFound(deleteMessage(discord, channelId, row.message_id))
    row.message_id = null
    row.message_fingerprint = null
  }

  row.state = target
  await save()
  run.report[target] += 1
  noteChange(
    run.report,
    { id: row.an_id, title: row.title, startsAt: new Date(row.starts_at) },
    target === "cancelled" ? "cancelled" : "taken down"
  )
}

const reconcileEvent = async (
  run: RunContext,
  event: ChapterEvent,
  existing: StoredEvent | undefined,
  guildEvents: GuildEvent[]
): Promise<void> => {
  const { db, discord, guildId, channelId, now, report } = run
  const row = toRow(event, existing, now)
  // Writes only what changed since the last save; most hours nothing has.
  let saved: StoredEvent | undefined = existing
  const save = async () => {
    if (saved && !hasChanged(row, saved)) return
    await saveEvent(db, row)
    saved = { ...row }
  }
  const started = event.startsAt <= now
  const pageUrl = event.url
  const copies = pageUrl
    ? guildEvents.filter((guildEvent) => linksToPage(guildEvent, pageUrl))
    : []

  // Prefer the tracked event, then the copy with the most Interested.
  // Create one only if neither exists.
  if (
    !guildEvents.some((guildEvent) => guildEvent.id === row.discord_event_id)
  ) {
    row.discord_event_id = null
    row.event_fingerprint = null
    if (!started) {
      const [mostInterested] = [...copies].sort(
        (a, b) => (b.user_count ?? 0) - (a.user_count ?? 0)
      )
      if (mostInterested) {
        row.discord_event_id = mostInterested.id
        report.adopted += 1
        noteChange(report, event, "taken over")
      } else {
        const payload = scheduledEventPayload(event, linksFor(run, row))
        const created = await createScheduledEvent(discord, guildId, payload)
        row.discord_event_id = created.id
        row.event_fingerprint = await fingerprint(payload)
        report.created += 1
        noteChange(report, event, "new")
      }
      await save()
    }
  }

  // Duplicates from the old bot's refreshes. Skips human-made copies, and
  // deletes nothing until there's a copy to keep.
  for (const copy of row.discord_event_id ? copies : []) {
    if (copy.id === row.discord_event_id || !copy.creator?.bot) continue
    await ignoreNotFound(deleteScheduledEvent(discord, guildId, copy.id))
    report.duplicatesDeleted += 1
    noteChange(report, event, "old copies deleted")
  }

  if (!row.message_id && !started && isPostingHour(now)) {
    const payload = announcementPayload(event, linksFor(run, row))
    const message = await createMessage(discord, channelId, payload)
    row.message_id = message.id
    row.message_fingerprint = await fingerprint(payload)
    report.posted += 1
    noteChange(report, event, "announced")
    await save()
  }

  // Discord won't reschedule an event once it has started.
  if (row.discord_event_id && !started) {
    const payload = scheduledEventPayload(event, linksFor(run, row))
    const print = await fingerprint(payload)
    if (print !== row.event_fingerprint) {
      try {
        await editScheduledEvent(
          discord,
          guildId,
          row.discord_event_id,
          payload
        )
        row.event_fingerprint = print
        // Linking up a just-made or taken-over event isn't news.
        if (existing?.event_fingerprint) {
          report.updated += 1
          noteChange(report, event, "updated")
        }
      } catch (err) {
        if (!isNotFound(err)) throw err
        row.discord_event_id = null
        row.event_fingerprint = null
      }
    }
  }

  if (row.message_id) {
    const payload = announcementPayload(event, linksFor(run, row))
    const print = await fingerprint(payload)
    if (print !== row.message_fingerprint) {
      try {
        await editMessage(discord, channelId, row.message_id, payload)
        row.message_fingerprint = print
        if (existing?.message_fingerprint) {
          report.updated += 1
          noteChange(report, event, "updated")
        }
      } catch (err) {
        if (!isNotFound(err)) throw err
        row.message_id = null
        row.message_fingerprint = null
      }
    }
  }

  await save()
}

/** Reconciles Discord with Action Network. Idempotent. */
const syncEvents = async ({
  db,
  token,
  apiKey,
  budget,
  guildId,
  channelId,
  now,
}: SyncOptions): Promise<SyncReport> => {
  const report = emptyReport()
  const discord = { token, budget }
  const run: RunContext = { db, discord, guildId, channelId, now, report }

  const since = new Date(now.getTime() - LOOKBACK_MS)
  const anEvents = await fetchActionNetworkEvents({ apiKey, budget, since })
  const rows = await loadEvents(db)
  const guildEvents = await listScheduledEvents(discord, guildId)
  const byId = new Map(anEvents.map((event) => [event.id, event]))

  // Log and skip a failing event; budget and rate limits end the run.
  const attempt = async (
    target: { eventId: string; title: string },
    step: () => Promise<void>
  ) => {
    try {
      await step()
    } catch (err) {
      if (endsRunEarly(err)) throw err
      report.failed += 1
      const reason = err instanceof Error ? err.message : "Unknown error"
      report.failures.push({ ...target, reason })
      console.error(`[events-bot] ${target.title} failed:`, reason)
    }
  }

  try {
    // Take-downs first; they're the most time-sensitive.
    if (anEvents.length === 0 && rows.size > 0) {
      console.warn(
        "[events-bot] Action Network returned no events; taking nothing down"
      )
    } else {
      for (const row of rows.values()) {
        const event = byId.get(row.an_id)
        const target = targetState(event)
        const ended = event
          ? hasEnded(event.startsAt, event.endsAt, now)
          : hasEnded(
              new Date(row.starts_at),
              row.ends_at ? new Date(row.ends_at) : null,
              now
            )
        if (target === "listed" || target === row.state || ended) continue
        // Started before the lookback, so it wasn't requested, not deleted.
        if (!event && new Date(row.starts_at) < since) continue
        needRoomForEvent(budget)
        await attempt({ eventId: row.an_id, title: row.title }, () =>
          takeDown(run, row, target, event)
        )
      }
    }

    const listable = anEvents
      .filter(
        (event) =>
          targetState(event) === "listed" &&
          !hasEnded(event.startsAt, event.endsAt, now)
      )
      .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())

    for (const event of listable) {
      needRoomForEvent(budget)
      await attempt({ eventId: event.id, title: event.title }, () =>
        reconcileEvent(run, event, rows.get(event.id), guildEvents)
      )
    }

    await pruneEvents(db, now)
  } catch (err) {
    if (!endsRunEarly(err)) throw err
    report.stoppedEarly = true
    const reason = err instanceof Error ? err.message : "Unknown error"
    console.warn("[events-bot] sync stopped early:", reason)
  }

  return report
}

export {
  syncEvents,
  type SyncAction,
  type SyncChange,
  type SyncFailure,
  type SyncOptions,
  type SyncReport,
}
