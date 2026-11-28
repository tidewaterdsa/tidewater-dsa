import { isEqual } from "@/lib/change-log/diff"
import { isPublishedId } from "@/lib/change-log/documents"
import type {
  EntrySummary,
  FieldChange,
  JsonValue,
} from "@/lib/change-log/types"

type Action =
  | "edited"
  | "published"
  | "unpublished"
  | "discarded"
  | "created"
  | "changed-live"
  | "deleted"
  | "uploaded"
  | "gap"
  | "baseline"
  | "members"
  | "checkpoint"

interface Activity {
  key: string
  action: Action
  actorId: string | null
  actorName: string | null
  baseId: string | null
  documentType: string | null
  documentTitle: string | null
  start: string
  end: string
  /** Oldest first. */
  entries: EntrySummary[]
  /** Net effect across every entry in the activity. */
  changes: FieldChange[]
}

// Saves further apart than this start a new session.
const SESSION_GAP_MS = 15 * 60 * 1000

const ASSET_TYPES = new Set(["sanity.imageAsset", "sanity.fileAsset"])

const timeOf = (entry: EntrySummary): string =>
  entry.occurredAt ?? entry.recordedAt

const netChange = (
  path: string,
  from: JsonValue | undefined,
  to: JsonValue | undefined
): FieldChange | null => {
  if (from === undefined && to === undefined) return null
  if (from === undefined) return { path, op: "add", to }
  if (to === undefined) return { path, op: "remove", from }
  return isEqual(from, to) ? null : { path, op: "set", from, to }
}

/** Collapses a run of saves to first-before → last-after per path. */
const mergeChanges = (lists: FieldChange[][]): FieldChange[] => {
  const byPath = new Map<string, FieldChange | null>()

  for (const change of lists.flat()) {
    const previous = byPath.get(change.path)

    if (!previous) {
      byPath.set(change.path, change)
    } else if (change.op === "reorder") {
      byPath.set(change.path, { ...change, from: previous.from })
    } else {
      const from = previous.op === "add" ? undefined : previous.from
      const to = change.op === "remove" ? undefined : change.to
      byPath.set(change.path, netChange(change.path, from, to))
    }
  }

  return [...byPath.values()].filter(
    (change): change is FieldChange => change !== null
  )
}

const classify = (
  entries: EntrySummary[]
): { action: Action; changes: FieldChange[] } => {
  const published = entries.find(
    (e) => e.documentId && isPublishedId(e.documentId)
  )
  const drafts = entries.filter((e) => e !== published)
  const draftOp = (op: string) => drafts.some((e) => e.operation === op)

  if (published?.documentType && ASSET_TYPES.has(published.documentType)) {
    return {
      action: published.operation === "delete" ? "deleted" : "uploaded",
      changes: [],
    }
  }

  if (published) {
    const changes = published.changes ?? []
    if (published.operation === "delete") {
      return {
        action: draftOp("create") ? "unpublished" : "deleted",
        changes: [],
      }
    }
    if (draftOp("delete")) return { action: "published", changes }
    return {
      action: published.operation === "create" ? "created" : "changed-live",
      changes,
    }
  }

  if (draftOp("delete")) return { action: "discarded", changes: [] }
  return {
    action: "edited",
    changes: mergeChanges(drafts.map((e) => e.changes ?? [])),
  }
}

const activityFrom = (
  key: string,
  entries: EntrySummary[],
  action: Action,
  changes: FieldChange[]
): Activity => {
  const lead = entries.find((e) => e.actorId) ?? entries[0]
  const titled =
    [...entries].reverse().find((e) => e.documentTitle) ?? entries[0]

  return {
    key,
    action,
    actorId: lead.actorId,
    actorName: lead.actorName,
    baseId: lead.baseId,
    documentType: lead.documentType,
    documentTitle: titled.documentTitle,
    start: timeOf(entries[0]),
    end: timeOf(entries[entries.length - 1]),
    entries,
    changes,
  }
}

interface Bucket {
  key: string
  type: "baseline" | "single" | "transaction"
  entries: EntrySummary[]
}

const toActivity = ({ key, type, entries }: Bucket): Activity => {
  if (type === "baseline") {
    return activityFrom(key, entries, "baseline", [])
  }

  if (type === "single") {
    const [entry] = entries
    const action: Action =
      entry.kind === "change" || entry.kind === "baseline"
        ? "edited"
        : entry.kind
    return activityFrom(key, entries, action, entry.changes ?? [])
  }

  const { action, changes } = classify(entries)
  return activityFrom(key, entries, action, changes)
}

/** One activity per transaction and document; Sanity's publish is a draft delete plus a published write. */
const toTransactions = (oldestFirst: EntrySummary[]): Activity[] => {
  const buckets: Bucket[] = []
  const byTransaction = new Map<string, Bucket>()

  for (const entry of oldestFirst) {
    const last = buckets[buckets.length - 1]

    // The first run records every existing document; show that as one line.
    if (entry.kind === "baseline") {
      if (last?.type === "baseline") last.entries.push(entry)
      else
        buckets.push({
          key: `baseline-${entry.id}`,
          type: "baseline",
          entries: [entry],
        })
      continue
    }

    if (entry.kind !== "change") {
      buckets.push({
        key: `entry-${entry.id}`,
        type: "single",
        entries: [entry],
      })
      continue
    }

    const key = `${entry.transactionId ?? `entry-${entry.id}`}:${entry.baseId}`
    const existing = byTransaction.get(key)
    if (existing) {
      existing.entries.push(entry)
    } else {
      const bucket: Bucket = { key, type: "transaction", entries: [entry] }
      byTransaction.set(key, bucket)
      buckets.push(bucket)
    }
  }

  return buckets.map(toActivity)
}

const sessionKey = (a: Activity) => `${a.actorId}|${a.baseId}`

/**
 * Groups activity for display, newest first. Consecutive draft saves by one person on
 * one document become a single session; anything else on that document ends it.
 */
const groupActivity = (newestFirst: EntrySummary[]): Activity[] => {
  const transactions = toTransactions([...newestFirst].reverse())
  const result: Activity[] = []
  const open = new Map<string, Activity>()

  for (const activity of transactions) {
    if (activity.action !== "edited") {
      for (const [key, session] of open) {
        if (session.baseId === activity.baseId) open.delete(key)
      }
      result.push(activity)
      continue
    }

    const key = sessionKey(activity)
    const session = open.get(key)
    const closeEnough =
      session &&
      Date.parse(activity.start) - Date.parse(session.end) <= SESSION_GAP_MS

    if (session && closeEnough) {
      const merged: Activity = {
        ...session,
        end: activity.end,
        entries: [...session.entries, ...activity.entries],
        changes: mergeChanges([session.changes, activity.changes]),
      }
      result[result.indexOf(session)] = merged
      open.set(key, merged)
    } else {
      result.push(activity)
      open.set(key, activity)
    }
  }

  return result.reverse()
}

export { groupActivity, type Action, type Activity }
