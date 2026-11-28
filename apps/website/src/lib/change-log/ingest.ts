import { appendEntries, type NewEntry } from "./chain"
import { diffDocuments } from "./diff"
import { notifyDiscord } from "./discord"
import { baseIdOf, documentTitleOf, isPublishedId } from "./documents"
import { describeGap, gapSummary } from "./gaps"
import { fetchDocumentAt, resolveUserNames } from "./sanity-api"
import { lastEntryFor, lastSnapshotFor } from "./queries"
import type {
  GapDetail,
  JsonObject,
  Operation,
  SanityDocumentJson,
} from "./types"

interface IngestEnv {
  CHANGE_LOG_DB: D1Database
  CHANGE_LOG_SANITY_TOKEN?: string
  CHANGE_LOG_DISCORD_WEBHOOK_URL?: string
  CACHE?: KVNamespace
  ENVIRONMENT?: string
}

interface Delivery {
  deliveryId: string | null
  transactionId: string | null
  occurredAt: string | null
  operation: Operation
  actorId: string | null
  before: SanityDocumentJson | null
  after: SanityDocumentJson | null
}

type IngestResult =
  | { status: "duplicate" }
  | { status: "recorded"; ids: number[]; alert: Promise<void> | null }

const isDuplicate = async (
  db: D1Database,
  transactionId: string,
  documentId: string
): Promise<boolean> => {
  const row = await db
    .prepare(
      `SELECT id FROM change_log
       WHERE kind = 'change' AND transaction_id = ? AND document_id = ?`
    )
    .bind(transactionId, documentId)
    .first<{ id: number }>()
  return row !== null
}

// A new draft starts as a copy of the published doc, so diff against that or the
// first keystroke shows up as every field being added. Sanity's history covers
// documents the log has no copy of yet (before the first baseline, or locally).
const publishedBase = async (
  env: IngestEnv,
  baseId: string,
  at: string | null
): Promise<JsonObject | null> => {
  const logged = await lastSnapshotFor(env.CHANGE_LOG_DB, baseId)
  if (logged || !env.CHANGE_LOG_SANITY_TOKEN) return logged

  try {
    return await fetchDocumentAt(
      env.CHANGE_LOG_SANITY_TOKEN,
      baseId,
      at ?? new Date().toISOString()
    )
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    console.warn(`[change-log] no published copy of ${baseId}: ${reason}`)
    return null
  }
}

/** Records one webhook delivery, preceded by a gap entry if the last logged revision doesn't line up. */
const recordDelivery = async (
  env: IngestEnv,
  delivery: Delivery
): Promise<IngestResult> => {
  const db = env.CHANGE_LOG_DB
  const { before, after, operation } = delivery
  const doc = (after ?? before) as SanityDocumentJson
  const documentId = doc._id
  const baseId = baseIdOf(documentId)
  const documentTitle = documentTitleOf(after) ?? documentTitleOf(before)
  const published = isPublishedId(documentId)

  if (
    delivery.transactionId &&
    (await isDuplicate(db, delivery.transactionId, documentId))
  ) {
    return { status: "duplicate" }
  }

  const revBefore = before?._rev ?? null
  const revAfter = after?._rev ?? null

  // Matching revAfter means the hourly check already logged this state as a gap.
  const last = await lastEntryFor(db, documentId)
  const missedSomething =
    last !== null && last.rev_after !== revBefore && last.rev_after !== revAfter

  const entries: NewEntry[] = []
  let gap: GapDetail | null = null

  if (missedSomething) {
    gap = await describeGap(env, {
      documentId,
      reason: "rev-mismatch",
      expectedRev: last.rev_after,
      foundRev: revBefore,
      detectedBy: "ingest",
      since: last.rev_after
        ? { transaction: last.rev_after }
        : { time: last.recorded_at },
    })

    entries.push({
      kind: "gap",
      documentId,
      baseId,
      documentType: doc._type,
      documentTitle,
      revBefore: last.rev_after,
      revAfter: revBefore,
      detail: gap,
    })
  }

  const actorNames = await resolveUserNames(
    delivery.actorId ? [delivery.actorId] : [],
    env.CHANGE_LOG_SANITY_TOKEN,
    env.CACHE
  )

  const diffBase =
    before ??
    (published ? null : await publishedBase(env, baseId, delivery.occurredAt))

  entries.push({
    kind: "change",
    occurredAt: delivery.occurredAt,
    transactionId: delivery.transactionId,
    deliveryId: delivery.deliveryId,
    documentId,
    baseId,
    documentType: doc._type,
    documentTitle,
    operation,
    actorId: delivery.actorId,
    actorName: delivery.actorId
      ? (actorNames.get(delivery.actorId) ?? null)
      : null,
    revBefore,
    revAfter,
    changes: operation === "delete" ? [] : diffDocuments(diffBase, after),
    // Drafts change on every keystroke, so they only keep a copy when they're thrown away.
    snapshot: published
      ? (after ?? before)
      : operation === "delete"
        ? before
        : null,
  })

  const ids = await appendEntries(db, entries)

  const alert = gap
    ? notifyDiscord(
        env,
        `⚠️ Change log gap detected\n${gapSummary(documentTitle ?? documentId, gap)}`
      )
    : null

  return { status: "recorded", ids, alert }
}

export { recordDelivery, type Delivery, type IngestEnv }
