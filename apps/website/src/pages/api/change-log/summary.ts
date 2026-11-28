import type { APIRoute } from "astro"
import { jsonResponse, rejectNonMember } from "@/lib/change-log/http"
import { parseJson } from "@/lib/change-log/queries"
import type { CheckpointDetail, SummaryResponse } from "@/lib/change-log/types"

interface PersonRow {
  actor_id: string
  actor_name: string | null
}

interface DocumentRow {
  base_id: string
  document_type: string | null
  document_title: string | null
}

interface CheckpointRow {
  id: number
  recorded_at: string
  hash: string
  detail: string
}

/** Filter options and integrity status for the Studio tool. Names are as of each one's latest entry. */
export const GET: APIRoute = async ({ request, locals }) => {
  const db = locals.runtime?.env.CHANGE_LOG_DB
  if (!db) return jsonResponse({ error: "Change log is not configured." }, 503)

  const denied = await rejectNonMember(request)
  if (denied) return denied

  const [people, documents, total, checkpoint] = await db.batch([
    db.prepare(
      `SELECT actor_id, actor_name FROM change_log WHERE id IN
         (SELECT MAX(id) FROM change_log WHERE actor_id IS NOT NULL GROUP BY actor_id)
       ORDER BY actor_name COLLATE NOCASE`
    ),
    db.prepare(
      `SELECT base_id, document_type, document_title FROM change_log WHERE id IN
         (SELECT MAX(id) FROM change_log WHERE base_id IS NOT NULL GROUP BY base_id)
       ORDER BY document_title COLLATE NOCASE`
    ),
    db.prepare("SELECT COUNT(*) AS count FROM change_log"),
    db.prepare(
      `SELECT id, recorded_at, hash, detail FROM change_log
       WHERE kind = 'checkpoint' ORDER BY id DESC LIMIT 1`
    ),
  ])

  const lastCheckpoint = (checkpoint.results as CheckpointRow[])[0]

  const body: SummaryResponse = {
    people: (people.results as PersonRow[]).map((row) => ({
      id: row.actor_id,
      name: row.actor_name,
    })),
    documents: (documents.results as DocumentRow[]).map((row) => ({
      baseId: row.base_id,
      type: row.document_type,
      title: row.document_title,
    })),
    totalEntries: (total.results as { count: number }[])[0]?.count ?? 0,
    lastCheckpoint: lastCheckpoint
      ? {
          id: lastCheckpoint.id,
          recordedAt: lastCheckpoint.recorded_at,
          hash: lastCheckpoint.hash,
          detail: parseJson<CheckpointDetail>(
            lastCheckpoint.detail
          ) as CheckpointDetail,
        }
      : null,
  }

  return jsonResponse(body)
}
