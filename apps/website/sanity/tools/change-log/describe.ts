import {
  isArraySchemaType,
  isBlockSchemaType,
  isObjectSchemaType,
  type ObjectField,
  type Schema,
  type SchemaType,
} from "sanity"
import type { JsonObject, JsonValue } from "@/lib/change-log/types"
import {
  blockText,
  formatValue,
  humanize,
  isBlankValue,
  isObject,
  type RefTitle,
} from "./format"

type PathStep = { field: string } | { key: string }

type ItemFor = (key: string) => JsonObject | undefined

interface DescribedPath {
  field: string
  rest: string | null
  /** Schema type at the end of the path, for describing the value. */
  type: SchemaType | undefined
}

// A field name, or the [_key=="…"] that picks one item out of a list.
const STEP = /\[_key=="([^"]*)"\]|([^.[\]]+)/g

const TITLE_FIELDS = ["title", "name", "label", "heading", "headline"]

const parsePath = (path: string): PathStep[] =>
  [...path.matchAll(STEP)].map(([, key, field]) =>
    key !== undefined ? { key } : { field: field as string }
  )

const fieldsOf = (type: SchemaType | undefined) =>
  isObjectSchemaType(type) ? type.fields : []

/** The list member an item belongs to: by its _type, or the only one there is. */
const memberFor = (
  list: SchemaType | undefined,
  item: JsonValue | undefined
): SchemaType | undefined => {
  if (!isArraySchemaType(list)) return undefined
  const name = isObject(item) ? item._type : undefined
  return (
    list.of.find((member) => member.name === name) ??
    (list.of.length === 1 ? list.of[0] : undefined)
  )
}

const pick = (value: JsonValue, path: string): JsonValue | undefined =>
  path
    .split(".")
    .reduce<
      JsonValue | undefined
    >((v, key) => (isObject(v) ? v[key] : undefined), value)

/** The title the Studio's own list shows for an item, so the log uses the same words. */
const previewTitle = (
  type: SchemaType | undefined,
  item: JsonObject
): string | null => {
  const { select, prepare } = type?.preview ?? {}
  if (!select) return null

  const selection = Object.fromEntries(
    Object.entries(select).map(([name, path]) => [name, pick(item, path)])
  )
  try {
    const title = prepare ? prepare(selection).title : selection.title
    return typeof title === "string" && title.trim() ? title.trim() : null
  } catch {
    // prepare is written for saved items; a half-filled one can trip it.
    return null
  }
}

const isItem = (value: JsonValue | undefined): value is JsonObject =>
  isObject(value) &&
  blockText(value) === null &&
  typeof value._ref !== "string" &&
  typeof value.current !== "string" &&
  !isObject(value.asset)

const itemLabel = (
  type: SchemaType | undefined,
  item: JsonObject,
  refTitle: RefTitle
): string => {
  if (typeof item._ref === "string") return refTitle(item._ref)

  const titled = TITLE_FIELDS.map((name) => item[name]).find(
    (v): v is string => typeof v === "string" && v.trim() !== ""
  )
  return (
    previewTitle(type, item) ??
    titled ??
    type?.title ??
    humanize(typeof item._type === "string" ? item._type : "item")
  )
}

/** "Display Label: Training" for each filled-in field, in the Studio's order. */
const fieldLines = (
  type: SchemaType | undefined,
  item: JsonObject,
  refTitle: RefTitle
): string[] => {
  const fields = fieldsOf(type)
  const rank = (key: string) => {
    const i = fields.findIndex((f) => f.name === key)
    return i === -1 ? fields.length : i
  }

  return Object.keys(item)
    .filter((key) => !key.startsWith("_") && !isBlankValue(item[key]))
    .sort((a, b) => rank(a) - rank(b))
    .map((key) => {
      const title =
        fields.find((f) => f.name === key)?.type.title ?? humanize(key)
      return `${title}: ${formatValue(item[key], refTitle)}`
    })
}

/**
 * `types[_key=="a"].label` → "Event Types" › "Training › Display Label", in the
 * Studio's own titles. A path ending on an item doesn't name it; the value does.
 */
const describePath = (
  schema: Schema,
  documentType: string | null,
  path: string,
  itemFor: ItemFor,
  refTitle: RefTitle
): DescribedPath => {
  const steps = parsePath(path)
  const labels: string[] = []
  let type: SchemaType | undefined = documentType
    ? schema.get(documentType)
    : undefined

  for (const [i, step] of steps.entries()) {
    if ("field" in step) {
      const field: ObjectField | undefined = fieldsOf(type).find(
        (f) => f.name === step.field
      )
      labels.push(field?.type.title ?? humanize(step.field))
      type = field?.type
      continue
    }

    const item = itemFor(step.key)
    type = memberFor(type, item)
    // Spans and marks inside rich text mean nothing to an editor; the text shows below.
    if (isBlockSchemaType(type) || item?._type === "block") break
    if (item && i < steps.length - 1)
      labels.push(itemLabel(type, item, refTitle))
  }

  const [field = path, ...rest] = labels
  return { field, rest: rest.length > 0 ? rest.join(" › ") : null, type }
}

export { describePath, fieldLines, isItem, itemLabel, memberFor, type ItemFor }
