// D1 reads shared by ingest, the hourly check, and the API routes.
import type { StoredRow } from "./chain"
import type {
  EntryFull,
  EntryKind,
  EntrySummary,
  FieldChange,
  JsonObject,
  Operation,
} from "./types"

interface LastEntry {
  id: number
  kind: EntryKind
  operation: Operation | null
  rev_after: string | null
  recorded_at: string
}

const parseJson = <T>(text: string | null): T | null =>
  text === null ? null : (JSON.parse(text) as T)

const lastEntryFor = (db: D1Database, documentId: string) =>
  db
    .prepare(
      `SELECT id, kind, operation, rev_after, recorded_at FROM change_log
       WHERE document_id = ? ORDER BY id DESC LIMIT 1`
    )
    .bind(documentId)
    .first<LastEntry>()

/** Latest logged state of a document, or null if it's deleted or was never captured. */
const lastSnapshotFor = async (
  db: D1Database,
  documentId: string
): Promise<JsonObject | null> => {
  const row = await db
    .prepare(
      `SELECT operation, snapshot FROM change_log
       WHERE document_id = ? ORDER BY id DESC LIMIT 1`
    )
    .bind(documentId)
    .first<{ operation: Operation | null; snapshot: string | null }>()

  if (!row || row.operation === "delete") return null
  return parseJson<JsonObject>(row.snapshot)
}

/** Everything but the snapshot, which can be large. */
type SummaryRow = Omit<StoredRow, "snapshot" | "prev_hash" | "hash"> & {
  has_snapshot: number
}

const SUMMARY_COLUMNS = `id, recorded_at, kind, occurred_at, transaction_id, document_id,
  base_id, document_type, document_title, operation, actor_id, actor_name, rev_before,
  rev_after, changes, detail, (snapshot IS NOT NULL) AS has_snapshot`

const toSummary = (row: SummaryRow): EntrySummary => ({
  id: row.id,
  recordedAt: row.recorded_at ?? "",
  kind: row.kind as EntryKind,
  occurredAt: row.occurred_at,
  transactionId: row.transaction_id,
  documentId: row.document_id,
  baseId: row.base_id,
  documentType: row.document_type,
  documentTitle: row.document_title,
  operation: row.operation as Operation | null,
  actorId: row.actor_id,
  actorName: row.actor_name,
  revBefore: row.rev_before,
  revAfter: row.rev_after,
  changes: parseJson<FieldChange[]>(row.changes),
  detail: parseJson<JsonObject>(row.detail),
  hasSnapshot: row.has_snapshot === 1,
})

const toFull = (row: StoredRow): EntryFull => ({
  ...toSummary({ ...row, has_snapshot: row.snapshot === null ? 0 : 1 }),
  snapshot: parseJson<JsonObject>(row.snapshot),
  prevHash: row.prev_hash,
  hash: row.hash,
})

export {
  lastEntryFor,
  lastSnapshotFor,
  parseJson,
  SUMMARY_COLUMNS,
  toFull,
  toSummary,
  type LastEntry,
  type SummaryRow,
}
