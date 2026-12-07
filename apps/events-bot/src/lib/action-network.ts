import type {
  ActionNetworkEvent,
  ActionNetworkLocation,
  ChapterEvent,
} from "@/types"
import type { RequestBudget } from "./budget"
import { localDate, parseActionNetworkTime, sleep } from "./time"

const EVENTS_URL = "https://actionnetwork.org/api/v2/events"
const API_ORIGIN = "https://actionnetwork.org/"
const ID_PREFIX = "action_network:"
const DAY_MS = 86_400_000
// Action Network allows 4 calls a second.
const PAGE_DELAY_MS = 300

interface EventsPage {
  _embedded?: { "osdi:events"?: ActionNetworkEvent[] }
  _links?: { next?: { href?: string } }
}

interface FetchOptions {
  apiKey: string
  budget: RequestBudget
  /** Skip events that started before this. */
  since: Date
}

const describeLocation = (location?: ActionNetworkLocation): string | null => {
  const parts = [
    location?.venue,
    location?.address_lines?.[0],
    location?.locality,
  ]
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part))
  return parts.length > 0 ? [...new Set(parts)].join(", ") : null
}

/** Null for anything the bot can't schedule: no ID, title or start time. */
const toChapterEvent = (event: ActionNetworkEvent): ChapterEvent | null => {
  const id = event.identifiers
    ?.find((identifier) => identifier.startsWith(ID_PREFIX))
    ?.slice(ID_PREFIX.length)
  const title = event.title?.trim()
  const startsAt = event.start_date
    ? parseActionNetworkTime(event.start_date)
    : null
  if (!id || !title || !startsAt) return null

  const url = event.browser_url
  return {
    id,
    title,
    url: url && /^https?:\/\//.test(url) ? url : null,
    location: describeLocation(event.location),
    startsAt,
    endsAt: event.end_date ? parseActionNetworkTime(event.end_date) : null,
    // Older events can leave status out; nearly all events are "confirmed".
    status: event.status ?? "confirmed",
    hidden: event["action_network:hidden"] === true,
  }
}

// Filtered by start date so the request doesn't grow with the chapter's
// history. A day's slack, since Action Network compares local dates.
const firstPageUrl = (since: Date): string => {
  const day = localDate(new Date(since.getTime() - DAY_MS))
  return `${EVENTS_URL}?filter=${encodeURIComponent(`start_date gt '${day}'`)}`
}

/**
 * The chapter's events from `since` on. Throws if any page fails, since a
 * partial list would look like deleted events.
 */
const fetchActionNetworkEvents = async ({
  apiKey,
  budget,
  since,
}: FetchOptions): Promise<ChapterEvent[]> => {
  const events: ChapterEvent[] = []
  let url: string | undefined = firstPageUrl(since)

  for (let page = 0; url; page += 1) {
    // The key only ever goes back to Action Network.
    if (!url.startsWith(API_ORIGIN)) {
      throw new Error(`Refusing to follow a pagination link to ${url}`)
    }
    if (page > 0) await sleep(PAGE_DELAY_MS)

    budget.take()
    const res = await fetch(url, { headers: { "OSDI-API-Token": apiKey } })
    if (!res.ok) {
      const body = await res.text().catch(() => "")
      throw new Error(`Action Network API ${res.status}: ${body.slice(0, 400)}`)
    }

    const data = (await res.json()) as EventsPage
    for (const event of data._embedded?.["osdi:events"] ?? []) {
      const parsed = toChapterEvent(event)
      if (parsed) events.push(parsed)
    }
    url = data._links?.next?.href
  }

  return events
}

export { fetchActionNetworkEvents, toChapterEvent, type EventsPage }
