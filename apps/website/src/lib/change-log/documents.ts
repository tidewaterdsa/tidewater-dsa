import type { JsonObject } from "./types"

const DRAFTS_PREFIX = "drafts."
const VERSIONS_PREFIX = "versions."

const TITLE_FIELDS = ["title", "name", "label", "titleHint", "originalFilename"]

// Presentation tool bookkeeping: short-lived, and each one holds a live preview secret.
const IGNORED_TYPES = ["sanity.previewUrlSecret"]

/** `drafts.x` and `versions.<release>.x` both belong to `x`. */
const baseIdOf = (id: string): string => {
  if (id.startsWith(DRAFTS_PREFIX)) return id.slice(DRAFTS_PREFIX.length)

  if (id.startsWith(VERSIONS_PREFIX)) {
    const rest = id.slice(VERSIONS_PREFIX.length)
    const dot = rest.indexOf(".")
    return dot === -1 ? rest : rest.slice(dot + 1)
  }

  return id
}

const isPublishedId = (id: string): boolean => baseIdOf(id) === id

const isIgnoredType = (type: string): boolean => IGNORED_TYPES.includes(type)

const documentTitleOf = (doc: JsonObject | null): string | null => {
  if (!doc) return null

  for (const field of TITLE_FIELDS) {
    const value = doc[field]
    if (typeof value === "string" && value.trim()) return value.trim()
  }

  return null
}

export {
  baseIdOf,
  documentTitleOf,
  IGNORED_TYPES,
  isIgnoredType,
  isPublishedId,
}
