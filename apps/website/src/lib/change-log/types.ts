/** Shared between the Worker routes and the Studio tool. */

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | JsonObject

export interface JsonObject {
  [key: string]: JsonValue
}

export interface SanityDocumentJson extends JsonObject {
  _id: string
  _type: string
  _rev: string
}

export type EntryKind = "change" | "gap" | "baseline" | "members" | "checkpoint"

export type Operation = "create" | "update" | "delete"

/** `from`/`to` are omitted when the value didn't exist on that side. */
export interface FieldChange {
  path: string
  op: "add" | "remove" | "set" | "reorder"
  from?: JsonValue
  to?: JsonValue
}

export type GapReason = "rev-mismatch" | "untracked" | "missing"

export interface GapTransaction extends JsonObject {
  id: string
  timestamp: string | null
  authorId: string | null
  authorName: string | null
}

export interface GapDetail extends JsonObject {
  reason: GapReason
  expectedRev: string | null
  foundRev: string | null
  detectedBy: "ingest" | "reconcile"
  /** From Sanity's history API, when it still has them. */
  transactions: GapTransaction[]
}

export interface Member extends JsonObject {
  id: string
  name: string | null
  role: string
  isRobot: boolean
}

export interface MembersDetail extends JsonObject {
  members: Member[]
  added: Member[]
  removed: Member[]
  roleChanged: { id: string; name: string | null; from: string; to: string }[]
}

export interface CheckpointDetail extends JsonObject {
  fromId: number
  toId: number
  /** Hash of row `toId`; the next checkpoint verifies onward from here. */
  toHash: string
  entries: number
  verified: boolean
  /** First row whose hash didn't match, when verification failed. */
  brokenAtId: number | null
}

/** A row as the read API returns it. Snapshots are only on the single-entry route. */
export interface EntrySummary {
  id: number
  recordedAt: string
  kind: EntryKind
  occurredAt: string | null
  transactionId: string | null
  documentId: string | null
  baseId: string | null
  documentType: string | null
  documentTitle: string | null
  operation: Operation | null
  actorId: string | null
  actorName: string | null
  revBefore: string | null
  revAfter: string | null
  changes: FieldChange[] | null
  detail: JsonObject | null
  hasSnapshot: boolean
}

export interface EntryFull extends EntrySummary {
  snapshot: JsonObject | null
  prevHash: string
  hash: string
}

export type EntryScope = "all" | "live" | "alerts"

export interface EntriesResponse {
  entries: EntrySummary[]
  nextCursor: number | null
}

export interface SummaryResponse {
  people: { id: string; name: string | null }[]
  documents: { baseId: string; type: string | null; title: string | null }[]
  totalEntries: number
  lastCheckpoint: {
    id: number
    recordedAt: string
    hash: string
    detail: CheckpointDetail
  } | null
}
