import type { Schema } from "sanity"
import { REGION_TIMEZONE } from "@/lib/region"
import type { JsonObject, JsonValue } from "@/lib/change-log/types"

const MAX_VALUE_CHARS = 300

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

/** Title of a referenced document, by its id. */
type RefTitle = (id: string) => string

const isObject = (value: JsonValue | undefined): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const humanize = (name: string): string =>
  name.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase())

const truncate = (text: string): string =>
  text.length > MAX_VALUE_CHARS ? `${text.slice(0, MAX_VALUE_CHARS)}…` : text

const blockText = (block: JsonObject): string | null => {
  if (block._type !== "block" || !Array.isArray(block.children)) return null
  return block.children
    .map((child) =>
      isObject(child) && typeof child.text === "string" ? child.text : ""
    )
    .join("")
}

// Asset ids carry the details: image-<hash>-1200x800-jpg, file-<hash>-pdf.
const assetLabel = (ref: string): string => {
  const [kind, , ...rest] = ref.split("-")
  const ext = rest.pop()?.toUpperCase()
  if (kind === "image") {
    const size = rest[0]?.replace("x", "×")
    return `Image (${[size, ext].filter(Boolean).join(" ")})`
  }
  return ext ? `File (${ext})` : "File"
}

const isBlankValue = (value: JsonValue | undefined): boolean => {
  if (value === undefined || value === null || value === "") return true
  if (Array.isArray(value)) return value.length === 0
  if (!isObject(value)) return false
  if (typeof value._ref === "string") return false
  return Object.entries(value).every(
    ([key, v]) => key.startsWith("_") || isBlankValue(v)
  )
}

/** Readable text for a stored value. Rich text shows as its plain text. */
const formatValue = (
  value: JsonValue | undefined,
  refTitle?: RefTitle
): string => {
  if (value === undefined) return "—"
  if (value === null) return "(empty)"
  if (typeof value === "string") return value || "(empty)"
  if (typeof value === "number" || typeof value === "boolean")
    return String(value)

  if (Array.isArray(value)) {
    if (value.length === 0) return "(none)"

    const texts = value.map((item) => (isObject(item) ? blockText(item) : null))
    if (texts.every((text) => text !== null)) return texts.join("\n\n")

    // Plain values and references read fine as a list; whole items don't.
    if (value.every((item) => !isObject(item) || typeof item._ref === "string"))
      return truncate(
        value.map((item) => formatValue(item, refTitle)).join(", ")
      )

    return `${value.length} items`
  }

  const text = blockText(value)
  if (text !== null) return text
  if (typeof value.text === "string") return value.text
  if (isObject(value.slug) && typeof value.slug.current === "string")
    return value.slug.current
  if (typeof value.current === "string") return value.current
  if (isObject(value.asset) && typeof value.asset._ref === "string")
    return assetLabel(value.asset._ref)
  if (typeof value._ref === "string")
    return refTitle ? refTitle(value._ref) : `Reference to ${value._ref}`

  const parts = Object.entries(value)
    .filter(([key, v]) => !key.startsWith("_") && !isBlankValue(v))
    .map(([key, v]) => `${humanize(key)}: ${formatValue(v, refTitle)}`)
  return parts.length > 0 ? truncate(parts.join(", ")) : "(empty)"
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
  blockText,
  documentTypeTitle,
  formatDateTime,
  formatRange,
  formatValue,
  humanize,
  isBlankValue,
  isObject,
  type RefTitle,
}
