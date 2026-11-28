import { sha256Hex } from "./chain"
import { fetchCurrentUser } from "./sanity-api"

const JSON_HEADERS = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
}

const VIEWER_CACHE_MS = 5 * 60 * 1000

// Per isolate. Keyed by a hash so raw tokens never sit in memory longer than a request.
const verifiedViewers = new Map<string, number>()

const jsonResponse = <T>(body: T, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: JSON_HEADERS })

/**
 * Any member of the Sanity project can read the log. Returns a response to send back
 * when the caller isn't one, or null to carry on.
 */
const rejectNonMember = async (request: Request): Promise<Response | null> => {
  const token = request.headers
    .get("Authorization")
    ?.match(/^Bearer (.+)$/)?.[1]
  if (!token) {
    return jsonResponse(
      { error: "Sign in to the Studio to view the change log." },
      401
    )
  }

  const key = await sha256Hex(token)
  const expires = verifiedViewers.get(key)
  if (expires && expires > Date.now()) return null

  const user = await fetchCurrentUser(token)
  if (!user) {
    verifiedViewers.delete(key)
    return jsonResponse(
      { error: "Only members of this Sanity project can view the change log." },
      403
    )
  }

  verifiedViewers.set(key, Date.now() + VIEWER_CACHE_MS)
  return null
}

export { jsonResponse, rejectNonMember }
