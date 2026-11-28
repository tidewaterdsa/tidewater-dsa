import { SANITY_API_VERSION } from "@/lib/sanity-config"
import type { JsonObject, SanityDocumentJson } from "./types"

const USER_CACHE_TTL_SECONDS = 60 * 60 * 24
const USER_CACHE_PREFIX = "change-log:user:v1:"

// identity() returns these for changes no person made.
const SPECIAL_ACTORS: Record<string, string> = {
  "<system>": "Sanity (system)",
  "<anonymous>": "Anonymous",
}

interface SanityConfig {
  projectId: string
  dataset: string
}

interface SanityUserResponse {
  id: string
  displayName?: string | null
}

interface CurrentUserResponse {
  id: string
  name?: string | null
  role?: string | null
}

interface ProjectResponse {
  members: { id: string; isRobot: boolean; roles: { name: string }[] }[]
}

interface HistoryTransaction {
  id: string
  timestamp: string | null
  author: string | null
}

interface QueryResponse<T> {
  result: T
}

const sanityConfig = (): SanityConfig => {
  const projectId = import.meta.env.PUBLIC_SANITY_PROJECT_ID as
    | string
    | undefined
  const dataset = import.meta.env.PUBLIC_SANITY_DATASET as string | undefined

  if (!projectId || !dataset) {
    throw new Error(
      "PUBLIC_SANITY_PROJECT_ID and PUBLIC_SANITY_DATASET must be set"
    )
  }

  return { projectId, dataset }
}

const projectApi = (path: string): string =>
  `https://${sanityConfig().projectId}.api.sanity.io/v${SANITY_API_VERSION}${path}`

const sanityFetch = async (url: string, token: string, init?: RequestInit) => {
  const res = await fetch(url, {
    ...init,
    headers: {
      ...init?.headers,
      Authorization: `Bearer ${token}`,
    },
  })

  if (!res.ok) {
    throw new Error(`Sanity ${res.status} for ${new URL(url).pathname}`)
  }

  return res
}

/** Raw perspective, so drafts and versions come back alongside published documents. */
const queryDocuments = async <T>(
  token: string,
  query: string,
  params: JsonObject = {}
): Promise<T> => {
  const { dataset } = sanityConfig()
  const res = await sanityFetch(
    projectApi(`/data/query/${dataset}?perspective=raw`),
    token,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, params }),
    }
  )
  const body = (await res.json()) as QueryResponse<T>
  return body.result
}

/**
 * Display names by user id, as they are right now. Names are best-effort: a lookup
 * failure leaves the name null rather than losing the entry.
 */
const resolveUserNames = async (
  ids: string[],
  token: string | undefined,
  cache: KVNamespace | undefined
): Promise<Map<string, string | null>> => {
  const names = new Map<string, string | null>()
  const toFetch: string[] = []

  for (const id of new Set(ids)) {
    if (id in SPECIAL_ACTORS) {
      names.set(id, SPECIAL_ACTORS[id])
      continue
    }

    const cached = await cache?.get(USER_CACHE_PREFIX + id)
    if (cached) names.set(id, cached)
    else toFetch.push(id)
  }

  if (toFetch.length === 0 || !token) return names

  try {
    const res = await sanityFetch(
      projectApi(`/users/${toFetch.map(encodeURIComponent).join(",")}`),
      token
    )
    // A single id comes back as an object, several as an array.
    const body = (await res.json()) as SanityUserResponse | SanityUserResponse[]
    const users = Array.isArray(body) ? body : [body]

    for (const user of users) {
      const name = user.displayName?.trim() || null
      names.set(user.id, name)
      if (name) {
        await cache?.put(USER_CACHE_PREFIX + user.id, name, {
          expirationTtl: USER_CACHE_TTL_SECONDS,
        })
      }
    }
  } catch (err) {
    const reason = err instanceof Error ? err.message : "Unknown error"
    console.error("[change-log] user lookup failed:", reason)
  }

  return names
}

/** Null when the token isn't a signed-in member of this project. */
const fetchCurrentUser = async (
  userToken: string
): Promise<CurrentUserResponse | null> => {
  try {
    const res = await sanityFetch(projectApi("/users/me"), userToken)
    const user = (await res.json()) as CurrentUserResponse
    return user.id && user.role ? user : null
  } catch {
    return null
  }
}

const fetchProjectMembers = async (token: string) => {
  const res = await sanityFetch(
    `https://api.sanity.io/v${SANITY_API_VERSION}/projects/${sanityConfig().projectId}`,
    token
  )
  const body = (await res.json()) as ProjectResponse
  // A member can hold several roles; flatten them so a change to any one shows up.
  return body.members.map((m) => ({
    id: m.id,
    isRobot: m.isRobot,
    role: m.roles
      .map((r) => r.name)
      .sort()
      .join(", "),
  }))
}

/** Sanity keeps this for a few days on the free plan, so an empty list is normal. */
const fetchHistoryTransactions = async (
  token: string,
  documentId: string,
  from: { transaction: string } | { time: string }
): Promise<HistoryTransaction[]> => {
  const { dataset } = sanityConfig()
  const params = new URLSearchParams({ excludeContent: "true", limit: "50" })

  if ("transaction" in from) params.set("fromTransaction", from.transaction)
  else params.set("fromTime", from.time)

  const res = await sanityFetch(
    projectApi(
      `/data/history/${dataset}/transactions/${encodeURIComponent(documentId)}?${params}`
    ),
    token
  )

  // NDJSON, one transaction per line.
  const text = await res.text()
  return text
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as HistoryTransaction)
}

/** The document as it stood at `time`, or null if it didn't exist yet. */
const fetchDocumentAt = async (
  token: string,
  documentId: string,
  time: string
): Promise<SanityDocumentJson | null> => {
  const { dataset } = sanityConfig()
  const res = await sanityFetch(
    projectApi(
      `/data/history/${dataset}/documents/${encodeURIComponent(documentId)}?${new URLSearchParams({ time })}`
    ),
    token
  )
  const body = (await res.json()) as { documents: SanityDocumentJson[] }
  return body.documents[0] ?? null
}

export {
  fetchCurrentUser,
  fetchDocumentAt,
  fetchHistoryTransactions,
  fetchProjectMembers,
  queryDocuments,
  resolveUserNames,
  sanityConfig,
}
