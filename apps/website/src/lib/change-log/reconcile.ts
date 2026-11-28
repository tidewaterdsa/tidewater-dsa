import { appendEntries, type NewEntry } from "./chain"
import { diffDocuments } from "./diff"
import { alertLines, notifyDiscord } from "./discord"
import { baseIdOf, documentTitleOf, IGNORED_TYPES } from "./documents"
import { describeGap, gapSummary } from "./gaps"
import { lastSnapshotFor } from "./queries"
import { queryDocuments } from "./sanity-api"
import type { ScheduledEnv } from "./scheduled"
import type { GapReason, SanityDocumentJson } from "./types"

// Sanity's retries span about two minutes, so anything newer may still be in flight.
const IN_FLIGHT_MS = 5 * 60 * 1000

// Keeps the first run's baseline inside the Worker's per-invocation limits.
const MAX_RECORDS_PER_RUN = 50
const MAX_HISTORY_LOOKUPS_PER_RUN = 20

const REVISIONS_QUERY = `*[!(_id in path("_.**")) && !(_type in $ignoredTypes)]{
  _id, _type, _rev, _updatedAt
}`
const DOCUMENTS_QUERY = `*[_id in $ids]`

interface DocumentRevision {
  _id: string
  _type: string
  _rev: string
  _updatedAt: string
}

interface LoggedDocument {
  document_id: string
  document_type: string | null
  document_title: string | null
  rev_after: string | null
  recorded_at: string
}

interface Candidate {
  reason: GapReason | "baseline"
  documentId: string
  documentType: string | null
  documentTitle: string | null
  expectedRev: string | null
  foundRev: string | null
}

const findCandidates = (
  current: DocumentRevision[],
  logged: Map<string, LoggedDocument>,
  logStartedAt: number | null,
  now: number
): Candidate[] => {
  const settled = (time: string) => Date.parse(time) <= now - IN_FLIGHT_MS
  const candidates: Candidate[] = []
  const present = new Set<string>()

  for (const doc of current) {
    present.add(doc._id)
    if (!settled(doc._updatedAt)) continue

    const last = logged.get(doc._id)
    const base = {
      documentId: doc._id,
      documentType: doc._type,
      documentTitle: last?.document_title ?? null,
      foundRev: doc._rev,
    }

    if (!last) {
      // Untouched since before logging began is a baseline, not a miss.
      const existedBefore =
        logStartedAt === null || Date.parse(doc._updatedAt) < logStartedAt
      candidates.push({
        ...base,
        reason: existedBefore ? "baseline" : "untracked",
        expectedRev: null,
      })
    } else if (last.rev_after !== doc._rev) {
      candidates.push({
        ...base,
        reason: "rev-mismatch",
        expectedRev: last.rev_after,
      })
    }
  }

  for (const last of logged.values()) {
    if (
      last.rev_after &&
      !present.has(last.document_id) &&
      settled(last.recorded_at)
    ) {
      candidates.push({
        reason: "missing",
        documentId: last.document_id,
        documentType: last.document_type,
        documentTitle: last.document_title,
        expectedRev: last.rev_after,
        foundRev: null,
      })
    }
  }

  // Real gaps before baseline, so a big first run can't crowd them out.
  return candidates.sort(
    (a, b) => Number(a.reason === "baseline") - Number(b.reason === "baseline")
  )
}

/** Logs anything that changed in Sanity without a webhook delivery reaching us. */
const reconcileDocuments = async (
  env: ScheduledEnv,
  db: D1Database,
  token: string,
  now: number
): Promise<void> => {
  const [current, logged, first] = await Promise.all([
    queryDocuments<DocumentRevision[]>(token, REVISIONS_QUERY, {
      ignoredTypes: IGNORED_TYPES,
    }),
    db
      .prepare(
        `SELECT e.document_id, e.document_type, e.document_title, e.rev_after, e.recorded_at
         FROM change_log e JOIN (
           SELECT document_id, MAX(id) AS id FROM change_log
           WHERE document_id IS NOT NULL GROUP BY document_id
         ) latest ON e.id = latest.id`
      )
      .all<LoggedDocument>(),
    db
      .prepare("SELECT recorded_at FROM change_log ORDER BY id LIMIT 1")
      .first<{ recorded_at: string }>(),
  ])

  const logStartedAt = first ? Date.parse(first.recorded_at) : null
  const candidates = findCandidates(
    current,
    new Map(logged.results.map((row) => [row.document_id, row])),
    logStartedAt,
    now
  ).slice(0, MAX_RECORDS_PER_RUN)

  if (candidates.length === 0) return

  const ids = candidates
    .filter((c) => c.foundRev !== null)
    .map((c) => c.documentId)
  const documents = new Map(
    (ids.length > 0
      ? await queryDocuments<SanityDocumentJson[]>(token, DOCUMENTS_QUERY, {
          ids,
        })
      : []
    ).map((doc) => [doc._id, doc])
  )

  const entries: NewEntry[] = []
  const alerts: string[] = []
  let historyLookups = 0

  for (const candidate of candidates) {
    const doc = documents.get(candidate.documentId) ?? null
    const title = documentTitleOf(doc) ?? candidate.documentTitle
    const common = {
      documentId: candidate.documentId,
      baseId: baseIdOf(candidate.documentId),
      documentType: doc?._type ?? candidate.documentType,
      documentTitle: title,
      revBefore: candidate.expectedRev,
      revAfter: doc?._rev ?? null,
      snapshot: doc,
    }

    if (candidate.reason === "baseline") {
      if (!doc) continue
      entries.push({
        ...common,
        kind: "baseline",
        occurredAt: doc._updatedAt as string,
      })
      continue
    }

    const lookUpHistory = historyLookups++ < MAX_HISTORY_LOOKUPS_PER_RUN
    const detail = await describeGap(lookUpHistory ? env : {}, {
      documentId: candidate.documentId,
      reason: candidate.reason,
      expectedRev: candidate.expectedRev,
      foundRev: candidate.foundRev,
      detectedBy: "reconcile",
      since: candidate.expectedRev
        ? { transaction: candidate.expectedRev }
        : { time: new Date(logStartedAt ?? 0).toISOString() },
    })

    const authors = [
      ...new Set(
        detail.transactions.flatMap((tx) => (tx.authorId ? [tx.authorId] : []))
      ),
    ]
    const soleAuthor =
      authors.length === 1
        ? detail.transactions.find((tx) => tx.authorId === authors[0])
        : null
    const previous = await lastSnapshotFor(db, candidate.documentId)

    entries.push({
      ...common,
      kind: "gap",
      operation: candidate.reason === "missing" ? "delete" : null,
      occurredAt: (doc?._updatedAt as string | undefined) ?? null,
      actorId: soleAuthor?.authorId ?? null,
      actorName: soleAuthor?.authorName ?? null,
      changes: previous && doc ? diffDocuments(previous, doc) : null,
      detail,
    })
    alerts.push(gapSummary(title ?? candidate.documentId, detail))
  }

  await appendEntries(db, entries)

  if (alerts.length > 0) {
    await notifyDiscord(
      env,
      `⚠️ Change log gaps found by the hourly check\n${alertLines(alerts)}`
    )
  }
}

export { reconcileDocuments }
