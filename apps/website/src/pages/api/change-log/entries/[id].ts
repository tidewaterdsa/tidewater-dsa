import type { APIRoute } from "astro"
import type { StoredRow } from "@/lib/change-log/chain"
import { jsonResponse, rejectNonMember } from "@/lib/change-log/http"
import { toFull } from "@/lib/change-log/queries"

export const GET: APIRoute = async ({ request, params, locals }) => {
  const db = locals.runtime?.env.CHANGE_LOG_DB
  if (!db) return jsonResponse({ error: "Change log is not configured." }, 503)

  const denied = await rejectNonMember(request)
  if (denied) return denied

  const id = Number(params.id)
  if (!Number.isInteger(id) || id <= 0) {
    return jsonResponse({ error: "Invalid entry id." }, 400)
  }

  const row = await db
    .prepare("SELECT * FROM change_log WHERE id = ?")
    .bind(id)
    .first<StoredRow>()

  return row
    ? jsonResponse(toFull(row))
    : jsonResponse({ error: "Not found." }, 404)
}
