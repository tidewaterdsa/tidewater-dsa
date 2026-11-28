/**
 * Shape returned by the /api/google-calendar-events endpoint.
 * Trimmed down from the full GoogleCalendarEvent
 */
export interface GoogleCalendarEventRow {
  id: string
  title: string
  location: string | null
  startISO: string | null
  endISO: string | null
  isAllDay: boolean
  htmlLink: string
  /** Root id of the recurring series, null for one-off events. */
  seriesId: string | null
}

export type CustomizationScope = "series"

/** Raw row from CUSTOMIZATIONS_QUERY. GROQ returns null for unset fields. */
export interface CustomizationRow {
  _id: string
  googleEventId: string
  scope?: CustomizationScope | null
  featured?: boolean | null
  eventType?: string | null
  attendance?: string | null
  topics?: string[] | null
  workingGroup?: string | null
  rsvpLink?: string | null
  summary?: string | null
}

/** Customization doc joined onto an event or series. */
export interface Customization extends Omit<CustomizationRow, "_id"> {
  /** Open the editor with this - Studio resolves the draft from it. */
  publishedId: string
  /** What actually exists right now: `drafts.<id>` until published. Patch this one. */
  currentId: string
}

/** One date from Google Calendar, joined with its own customization (if any). */
export interface Occurrence extends GoogleCalendarEventRow {
  customization: Customization | null
  /** Its own doc sets something. Inside a series, that's an override. */
  isCustomized: boolean
  /** After falling back to the series. */
  featured: boolean
  isPast: boolean
}

export interface SeriesItem {
  kind: "series"
  /** Root series id, which a series customization is keyed on. */
  id: string
  title: string
  /** "Weekly", "Monthly"... from the gaps between dates. */
  cadence: string
  /** Every date in the fetched window, earliest first. */
  occurrences: Occurrence[]
  customization: Customization | null
  /** The series doc itself sets something. */
  hasSeriesSettings: boolean
}

export interface EventItem {
  kind: "event"
  id: string
  occurrence: Occurrence
}

export type ListItem = SeriesItem | EventItem

export interface ListFilters {
  search: string
  status: StatusFilter
  time: TimeFilter
}

export interface VisibleItem {
  item: ListItem
  /** The item's dates that pass the time filter, in display order. */
  dates: Occurrence[]
  isCustomized: boolean
}

export interface FacetCounts {
  /** Rows across all status/time buckets (unfiltered). */
  total: number
  /** Rows matching the current time+search filter, split by status. */
  byStatus: Record<StatusFilter, number>
  /** Rows matching the current status+search filter, split by time. */
  byTime: Record<TimeFilter, number>
}

/** Display data for the taxonomy slugs a customization stores. */
export interface Taxonomies {
  eventTypes: Map<string, { label: string; color: string | null }>
  workingGroups: Map<string, string>
}

/** What a write is about to customize: an existing doc, or one to create. */
export interface CustomizationTarget {
  googleEventId: string
  titleHint: string
  scope?: CustomizationScope
  customization: Customization | null
}

export type StatusFilter = "all" | "uncustomized" | "customized"
export type TimeFilter = "upcoming" | "past" | "all"
