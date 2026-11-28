import type { FieldChange, JsonObject, JsonValue } from "./types"

// Top-level _ fields are Sanity's bookkeeping (_rev, _updatedAt, _system, and
// whatever it adds next), never something an editor typed.
const isSystemField = (path: string, key: string) =>
  !path && key.startsWith("_")

type KeyedItem = JsonObject & { _key: string }

const isObject = (value: JsonValue | undefined): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const isKeyedItem = (value: JsonValue): value is KeyedItem =>
  isObject(value) && typeof value._key === "string"

const isEqual = (
  a: JsonValue | undefined,
  b: JsonValue | undefined
): boolean => {
  if (a === b) return true
  if (a === undefined || b === undefined) return false

  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false
    }
    return a.every((item, i) => isEqual(item, b[i]))
  }

  if (isObject(a) && isObject(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)])
    return [...keys].every((key) => isEqual(a[key], b[key]))
  }

  return false
}

const fieldPath = (path: string, field: string): string =>
  path ? `${path}.${field}` : field

const keyedPath = (path: string, key: string): string =>
  `${path}[_key=="${key}"]`

const diffValue = (
  from: JsonValue | undefined,
  to: JsonValue | undefined,
  path: string,
  changes: FieldChange[]
): void => {
  if (isEqual(from, to)) return

  if (from === undefined) {
    changes.push({ path, op: "add", to })
    return
  }

  if (to === undefined) {
    changes.push({ path, op: "remove", from })
    return
  }

  if (isObject(from) && isObject(to)) {
    diffObject(from, to, path, changes)
    return
  }

  if (Array.isArray(from) && Array.isArray(to)) {
    diffArray(from, to, path, changes)
    return
  }

  changes.push({ path, op: "set", from, to })
}

const diffObject = (
  from: JsonObject,
  to: JsonObject,
  path: string,
  changes: FieldChange[]
): void => {
  const keys = new Set([...Object.keys(from), ...Object.keys(to)])

  for (const key of keys) {
    if (isSystemField(path, key)) continue
    diffValue(from[key], to[key], fieldPath(path, key), changes)
  }
}

// Keyed arrays (Portable Text, Studio arrays of objects) diff per item, so one edited
// paragraph doesn't show up as the whole body changing.
const diffArray = (
  from: JsonValue[],
  to: JsonValue[],
  path: string,
  changes: FieldChange[]
): void => {
  if (!from.every(isKeyedItem) || !to.every(isKeyedItem)) {
    changes.push({ path, op: "set", from, to })
    return
  }

  const fromByKey = new Map(from.map((item) => [item._key, item]))
  const toByKey = new Map(to.map((item) => [item._key, item]))

  for (const item of from) {
    if (!toByKey.has(item._key)) {
      changes.push({
        path: keyedPath(path, item._key),
        op: "remove",
        from: item,
      })
    }
  }

  for (const item of to) {
    diffValue(
      fromByKey.get(item._key),
      item,
      keyedPath(path, item._key),
      changes
    )
  }

  const keptFrom = from
    .filter((item) => toByKey.has(item._key))
    .map((i) => i._key)
  const keptTo = to
    .filter((item) => fromByKey.has(item._key))
    .map((i) => i._key)

  if (!isEqual(keptFrom, keptTo)) {
    changes.push({ path, op: "reorder", from: keptFrom, to: keptTo })
  }
}

/** Field-level changes between two versions of a document. Either side may be null. */
const diffDocuments = (
  before: JsonObject | null,
  after: JsonObject | null
): FieldChange[] => {
  const changes: FieldChange[] = []
  diffObject(before ?? {}, after ?? {}, "", changes)
  return changes
}

export { diffDocuments, isEqual }
