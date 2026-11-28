import type { EntryKind, FieldChange, JsonObject, Operation } from "./types"

const GENESIS_HASH = "0".repeat(64)

const MAX_APPEND_ATTEMPTS = 5

// Order matters: it defines the hash. Keep in sync with scripts/verify-change-log.mjs.
const HASHED_COLUMNS = [
  "recorded_at",
  "kind",
  "occurred_at",
  "transaction_id",
  "delivery_id",
  "document_id",
  "base_id",
  "document_type",
  "document_title",
  "operation",
  "actor_id",
  "actor_name",
  "rev_before",
  "rev_after",
  "changes",
  "snapshot",
  "detail",
] as const

type HashedColumn = (typeof HASHED_COLUMNS)[number]

type StoredFields = Record<HashedColumn, string | null>

interface StoredRow extends StoredFields {
  id: number
  prev_hash: string
  hash: string
}

interface NewEntry {
  kind: EntryKind
  occurredAt?: string | null
  transactionId?: string | null
  deliveryId?: string | null
  documentId?: string | null
  baseId?: string | null
  documentType?: string | null
  documentTitle?: string | null
  operation?: Operation | null
  actorId?: string | null
  actorName?: string | null
  revBefore?: string | null
  revAfter?: string | null
  changes?: FieldChange[] | null
  snapshot?: JsonObject | null
  detail?: JsonObject | null
}

const json = (value: FieldChange[] | JsonObject | null | undefined) =>
  value == null ? null : JSON.stringify(value)

const toStoredFields = (entry: NewEntry, recordedAt: string): StoredFields => ({
  recorded_at: recordedAt,
  kind: entry.kind,
  occurred_at: entry.occurredAt ?? null,
  transaction_id: entry.transactionId ?? null,
  delivery_id: entry.deliveryId ?? null,
  document_id: entry.documentId ?? null,
  base_id: entry.baseId ?? null,
  document_type: entry.documentType ?? null,
  document_title: entry.documentTitle ?? null,
  operation: entry.operation ?? null,
  actor_id: entry.actorId ?? null,
  actor_name: entry.actorName ?? null,
  rev_before: entry.revBefore ?? null,
  rev_after: entry.revAfter ?? null,
  changes: json(entry.changes),
  snapshot: json(entry.snapshot),
  detail: json(entry.detail),
})

const sha256Hex = async (input: string): Promise<string> => {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(input)
  )
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
}

// Hashes the stored strings themselves, so verification never has to re-serialize JSON.
const hashRow = (prevHash: string, fields: StoredFields): Promise<string> =>
  sha256Hex(
    JSON.stringify([
      prevHash,
      ...HASHED_COLUMNS.map((column) => fields[column]),
    ])
  )

const INSERT_SQL = `INSERT INTO change_log (${[...HASHED_COLUMNS, "prev_hash", "hash"].join(", ")})
  VALUES (${[...HASHED_COLUMNS, "prev_hash", "hash"].map(() => "?").join(", ")})
  RETURNING id`

const isChainConflict = (err: Error): boolean =>
  err.message.includes("change_log.prev_hash")

const headHash = async (db: D1Database): Promise<string> => {
  const head = await db
    .prepare("SELECT hash FROM change_log ORDER BY id DESC LIMIT 1")
    .first<{ hash: string }>()
  return head?.hash ?? GENESIS_HASH
}

/**
 * Appends entries in order as one transaction. Retries when another writer took the
 * head first; the UNIQUE prev_hash constraint is what detects that.
 */
const appendEntries = async (
  db: D1Database,
  entries: NewEntry[]
): Promise<number[]> => {
  if (entries.length === 0) return []

  for (let attempt = 1; attempt <= MAX_APPEND_ATTEMPTS; attempt++) {
    const recordedAt = new Date().toISOString()
    let prevHash = await headHash(db)

    const statements: D1PreparedStatement[] = []
    for (const entry of entries) {
      const fields = toStoredFields(entry, recordedAt)
      const hash = await hashRow(prevHash, fields)
      const values = [
        ...HASHED_COLUMNS.map((column) => fields[column]),
        prevHash,
        hash,
      ]
      statements.push(db.prepare(INSERT_SQL).bind(...values))
      prevHash = hash
    }

    try {
      const results = await db.batch<{ id: number }>(statements)
      return results.map((result) => result.results[0].id)
    } catch (err) {
      if (err instanceof Error && isChainConflict(err)) continue
      throw err
    }
  }

  throw new Error("change log head kept moving; giving up")
}

/** Re-derives each row's hash. Rows must be consecutive and in id order. */
const findBrokenRow = async (
  rows: StoredRow[],
  expectedPrevHash: string
): Promise<number | null> => {
  let prevHash = expectedPrevHash

  for (const row of rows) {
    if (row.prev_hash !== prevHash) return row.id
    if ((await hashRow(prevHash, row)) !== row.hash) return row.id
    prevHash = row.hash
  }

  return null
}

export {
  appendEntries,
  findBrokenRow,
  GENESIS_HASH,
  HASHED_COLUMNS,
  sha256Hex,
  type NewEntry,
  type StoredRow,
}
