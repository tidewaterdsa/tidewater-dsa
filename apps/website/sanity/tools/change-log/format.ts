import type { Schema } from "sanity"
import { REGION_TIMEZONE } from "@/lib/region"
import type { JsonObject, JsonValue } from "@/lib/change-log/types"

const MAX_JSON_CHARS = 300

const KEY_SEGMENT = /\[_key=="[^"]*"\]/g

const DATE_TIME = new Intl.DateTimeFormat("en-US", {
  timeZone: REGION_TIMEZONE,
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
})

const TIME = new Intl.DateTimeFormat("en-US", {
  timeZone: REGION_TIMEZONE,
  hour: "numeric",
  minute: "2-digit",
})

const isObject = (value: JsonValue | undefined): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const humanize = (name: string): string =>
  name.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase())

const blockText = (block: JsonObject): string | null => {
  if (block._type !== "block" || !Array.isArray(block.children)) return null
  return block.children
    .map((child) =>
      isObject(child) && typeof child.text === "string" ? child.text : ""
    )
    .join("")
}

/** Readable text for a stored value. Rich text shows as its plain text. */
const formatValue = (value: JsonValue | undefined): string => {
  if (value === undefined) return "—"
  if (value === null) return "(empty)"
  if (typeof value === "string") return value || "(empty)"
  if (typeof value === "number" || typeof value === "boolean")
    return String(value)

  if (Array.isArray(value)) {
    if (value.length === 0) return "(none)"
    if (value.every((item) => typeof item === "string")) return value.join(", ")

    const texts = value.map((item) => (isObject(item) ? blockText(item) : null))
    if (texts.every((text) => text !== null)) return texts.join("\n\n")

    return `${value.length} items`
  }

  const text = blockText(value)
  if (text !== null) return text
  if (typeof value.text === "string") return value.text
  if (isObject(value.slug) && typeof value.slug.current === "string")
    return value.slug.current
  if (typeof value.current === "string") return value.current
  if (typeof value._ref === "string") return `Reference to ${value._ref}`
  if (isObject(value.asset) && typeof value.asset._ref === "string") {
    return `${value._type === "image" ? "Image" : "File"} ${value.asset._ref}`
  }

  const json = JSON.stringify(value)
  return json.length > MAX_JSON_CHARS
    ? `${json.slice(0, MAX_JSON_CHARS)}…`
    : json
}

/** `body[_key=="a"].children[_key=="b"].text` → "Body", "children › text". */
const formatPath = (
  schema: Schema,
  documentType: string | null,
  path: string
): { field: string; rest: string | null } => {
  const segments = path.replace(KEY_SEGMENT, "").split(".").filter(Boolean)
  const [name = path, ...rest] = segments

  const type = documentType ? schema.get(documentType) : undefined
  const fields = type && "fields" in type ? type.fields : []
  const match = fields.find((field) => field.name === name)

  return {
    field: match?.type.title ?? humanize(name),
    rest: rest.length > 0 ? rest.join(" › ") : null,
  }
}

const formatDateTime = (iso: string): string => DATE_TIME.format(new Date(iso))

const formatRange = (start: string, end: string): string => {
  const to = formatDateTime(end)
  // Saves in the same minute read as one moment, not "3:46 PM – 3:46 PM".
  return formatDateTime(start) === to
    ? to
    : `${TIME.format(new Date(start))} – ${to}`
}

const documentTypeTitle = (
  schema: Schema,
  type: string | null
): string | null => {
  if (!type) return null
  return schema.get(type)?.title ?? humanize(type)
}

export {
  documentTypeTitle,
  formatDateTime,
  formatPath,
  formatRange,
  formatValue,
}
