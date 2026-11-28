import type { APIRoute } from "astro"
import { jsonResponse, rejectNonMember } from "@/lib/change-log/http"
import {
  SUMMARY_COLUMNS,
  toSummary,
  type SummaryRow,
} from "@/lib/change-log/queries"
import type { EntriesResponse, EntryScope } from "@/lib/change-log/types"

const DEFAULT_LIMIT = 200
const MAX_LIMIT = 500

const SCOPE_FILTERS: Record<EntryScope, string | null> = {
  all: null,
  live: `(document_id IS NULL OR (document_id NOT LIKE 'drafts.%' AND document_id NOT LIKE 'versions.%'))`,
  alerts: `(kind IN ('gap', 'members') OR (kind = 'checkpoint' AND json_extract(detail, '$.verified') = 0))`,
}

const isScope = (value: string | null): value is EntryScope =>
  value !== null && value in SCOPE_FILTERS

const positiveInt = (raw: string | null): number | null => {
  const n = raw ? parseInt(raw, 10) : NaN
  return Number.isFinite(n) && n > 0 ? n : null
}

export const GET: APIRoute = async ({ request, url, locals }) => {
  const db = locals.runtime?.env.CHANGE_LOG_DB
  if (!db) return jsonResponse({ error: "Change log is not configured." }, 503)

  const denied = await rejectNonMember(request)
  if (denied) return denied

  const params = url.searchParams
  const limit = Math.min(
    positiveInt(params.get("limit")) ?? DEFAULT_LIMIT,
    MAX_LIMIT
  )
  const scope = params.get("scope")

  const where: string[] = []
  const binds: (string | number)[] = []

  const cursor = positiveInt(params.get("cursor"))
  if (cursor) {
    where.push("id < ?")
    binds.push(cursor)
  }

  const actor = params.get("actor")
  if (actor) {
    where.push("actor_id = ?")
    binds.push(actor)
  }

  const document = params.get("document")
  if (document) {
    where.push("base_id = ?")
    binds.push(document)
  }

  const since = params.get("since")
  if (since) {
    where.push("COALESCE(occurred_at, recorded_at) >= ?")
    binds.push(since)
  }

  const until = params.get("until")
  if (until) {
    where.push("COALESCE(occurred_at, recorded_at) < ?")
    binds.push(until)
  }

  const scopeFilter = isScope(scope) ? SCOPE_FILTERS[scope] : null
  if (scopeFilter) where.push(scopeFilter)

  // One extra row tells us whether there's another page.
  const { results } = await db
    .prepare(
      `SELECT ${SUMMARY_COLUMNS} FROM change_log
       ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY id DESC LIMIT ?`
    )
    .bind(...binds, limit + 1)
    .all<SummaryRow>()

  const page = results.slice(0, limit)
  const body: EntriesResponse = {
    entries: page.map(toSummary),
    nextCursor: results.length > limit ? page[page.length - 1].id : null,
  }

  return jsonResponse(body)
}
