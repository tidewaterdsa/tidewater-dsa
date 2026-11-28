import type {
  Customization,
  CustomizationRow,
  EventItem,
  GoogleCalendarEventRow,
  ListItem,
  Occurrence,
  SeriesItem,
} from "./types"
import { eventTime } from "./utils"

const DRAFTS_PREFIX = "drafts."
const DAY_MS = 24 * 60 * 60 * 1000

/** Editable fields only - a not-yet-saved row fits too. */
type CustomizationFields = Omit<
  CustomizationRow,
  "_id" | "googleEventId" | "scope"
>

// `featured: false` only means something on a date inside a series, where it skips
// that date. Elsewhere it's the same as unset.
const setsAnything = (
  customization: CustomizationFields,
  inSeries: boolean
): boolean =>
  customization.featured === true ||
  (inSeries && customization.featured === false) ||
  Boolean(customization.eventType) ||
  Boolean(customization.attendance) ||
  (customization.topics?.length ?? 0) > 0 ||
  Boolean(customization.workingGroup) ||
  Boolean(customization.rsvpLink) ||
  Boolean(customization.summary)

// The Studio client reads `raw`, so an edited customization comes back twice. Collapse
// to one per target, draft wins - it has the newest values.
const indexCustomizations = (rows: CustomizationRow[]) => {
  const byEventId = new Map<string, Customization>()
  const bySeriesId = new Map<string, Customization>()

  for (const { _id, ...fields } of rows) {
    const index = fields.scope === "series" ? bySeriesId : byEventId
    const isDraft = _id.startsWith(DRAFTS_PREFIX)
    if (index.has(fields.googleEventId) && !isDraft) continue

    index.set(fields.googleEventId, {
      ...fields,
      publishedId: isDraft ? _id.slice(DRAFTS_PREFIX.length) : _id,
      currentId: _id,
    })
  }

  return { byEventId, bySeriesId }
}

const byStart = (a: GoogleCalendarEventRow, b: GoogleCalendarEventRow) =>
  eventTime(a) - eventTime(b)

const isEventPast = (event: GoogleCalendarEventRow, now: number): boolean => {
  const relevantISO = event.endISO ?? event.startISO
  if (!relevantISO) return false
  return new Date(relevantISO).getTime() < now
}

const mostCommon = (values: string[]): string => {
  const counts = new Map<string, number>()
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1)

  let best = values[0] ?? ""
  for (const [value, count] of counts) {
    if (count > (counts.get(best) ?? 0)) best = value
  }
  return best
}

// Median gap, so one moved or cancelled date doesn't change the answer.
const describeCadence = (occurrences: Occurrence[]): string => {
  const gaps = occurrences
    .slice(1)
    .map((o, i) =>
      Math.round((eventTime(o) - eventTime(occurrences[i])) / DAY_MS)
    )
    .sort((a, b) => a - b)
  const median = gaps[Math.floor(gaps.length / 2)]

  if (median >= 6 && median <= 8) return "Weekly"
  if (median >= 13 && median <= 15) return "Every 2 weeks"
  if (median >= 27 && median <= 32) return "Monthly"
  return "Repeats"
}

/**
 * Group Google's expanded instances back into series, and join each date and series
 * with its customization. Dates inherit `featured` from their series.
 */
export const buildList = (
  events: GoogleCalendarEventRow[],
  rows: CustomizationRow[],
  now: number
): ListItem[] => {
  const { byEventId, bySeriesId } = indexCustomizations(rows)

  const eventsBySeries = new Map<string, GoogleCalendarEventRow[]>()
  for (const e of events) {
    if (!e.seriesId) continue
    const group = eventsBySeries.get(e.seriesId) ?? []
    group.push(e)
    eventsBySeries.set(e.seriesId, group)
  }

  // A series with one date in the window reads as a plain event, unless it's
  // already customized as a series.
  const isGrouped = (seriesId: string): boolean =>
    (eventsBySeries.get(seriesId)?.length ?? 0) > 1 || bySeriesId.has(seriesId)

  const toOccurrence = (
    event: GoogleCalendarEventRow,
    series: Customization | null,
    inSeries: boolean
  ): Occurrence => {
    const customization = byEventId.get(event.id) ?? null
    return {
      ...event,
      customization,
      isCustomized: customization
        ? setsAnything(customization, inSeries)
        : false,
      featured: customization?.featured ?? series?.featured ?? false,
      isPast: isEventPast(event, now),
    }
  }

  const items: ListItem[] = []
  const seriesDone = new Set<string>()

  for (const event of events) {
    const { seriesId } = event

    if (!seriesId || !isGrouped(seriesId)) {
      const occurrence = toOccurrence(event, null, false)
      items.push({
        kind: "event",
        id: event.id,
        occurrence,
      } satisfies EventItem)
      continue
    }

    if (seriesDone.has(seriesId)) continue
    seriesDone.add(seriesId)

    const customization = bySeriesId.get(seriesId) ?? null
    const occurrences = (eventsBySeries.get(seriesId) ?? [])
      .map((o) => toOccurrence(o, customization, true))
      .sort(byStart)

    // Instances can be renamed one at a time; the upcoming majority is the series' name now.
    const upcoming = occurrences.filter((o) => !o.isPast)
    const title = mostCommon(
      (upcoming.length > 0 ? upcoming : occurrences).map((o) => o.title)
    )

    items.push({
      kind: "series",
      id: seriesId,
      title,
      cadence: describeCadence(occurrences),
      occurrences,
      customization,
      hasSeriesSettings: customization
        ? setsAnything(customization, false)
        : false,
    } satisfies SeriesItem)
  }

  return items
}
