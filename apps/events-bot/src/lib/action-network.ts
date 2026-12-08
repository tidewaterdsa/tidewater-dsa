import type {
  ActionNetworkAttendance,
  ActionNetworkEvent,
  ActionNetworkLocation,
  ActionNetworkPerson,
  ChapterEvent,
  RsvpDetails,
} from "@/types"
import type { RequestBudget } from "./budget"
import { localDate, parseActionNetworkTime, sleep } from "./time"

const API_ORIGIN = "https://actionnetwork.org/"
const EVENTS_URL = "https://actionnetwork.org/api/v2/events"
const PEOPLE_URL = "https://actionnetwork.org/api/v2/people"
const EVENT_PAGE = /^https:\/\/actionnetwork\.org\/events\/([^/?#]+)/
const ID_PREFIX = "action_network:"
const DAY_MS = 86_400_000
// Action Network allows 4 calls a second.
const PAGE_DELAY_MS = 300

interface EventsPage {
  _embedded?: { "osdi:events"?: ActionNetworkEvent[] }
  _links?: { next?: { href?: string } }
}

/** Passed to every call: the chapter's key and this run's request budget. */
interface ActionNetworkContext {
  apiKey: string
  budget: RequestBudget
}

interface FetchOptions extends ActionNetworkContext {
  /** Skip events that started before this. */
  since: Date
}

interface RecordedAttendance {
  personId: string
  attendanceId: string | null
}

const idFrom = (identifiers?: string[]): string | null =>
  identifiers
    ?.find((identifier) => identifier.startsWith(ID_PREFIX))
    ?.slice(ID_PREFIX.length) ?? null

const actionNetworkFetch = async (
  { apiKey, budget }: ActionNetworkContext,
  url: string,
  init: RequestInit = {}
): Promise<Response> => {
  // The key only ever goes back to Action Network.
  if (!url.startsWith(API_ORIGIN)) {
    throw new Error(`Refusing to send the Action Network key to ${url}`)
  }

  budget.take()
  const res = await fetch(url, {
    ...init,
    headers: {
      "OSDI-API-Token": apiKey,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
    },
  })
  if (!res.ok) {
    const body = await res.text().catch(() => "")
    throw new Error(`Action Network API ${res.status}: ${body.slice(0, 400)}`)
  }
  return res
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
  const id = idFrom(event.identifiers)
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
  since,
  ...ctx
}: FetchOptions): Promise<ChapterEvent[]> => {
  const events: ChapterEvent[] = []
  let url: string | undefined = firstPageUrl(since)

  for (let page = 0; url; page += 1) {
    if (page > 0) await sleep(PAGE_DELAY_MS)
    const data = (await (
      await actionNetworkFetch(ctx, url)
    ).json()) as EventsPage
    for (const event of data._embedded?.["osdi:events"] ?? []) {
      const parsed = toChapterEvent(event)
      if (parsed) events.push(parsed)
    }
    url = data._links?.next?.href
  }

  return events
}

/**
 * RSVPs someone to an event. Action Network matches existing people by email
 * or phone, and sends the event's confirmation email if it has one.
 */
const recordAttendance = async (
  ctx: ActionNetworkContext,
  eventId: string,
  details: RsvpDetails
): Promise<RecordedAttendance> => {
  const person = {
    given_name: details.firstName,
    family_name: details.lastName,
    ...(details.email ? { email_addresses: [{ address: details.email }] } : {}),
    // No status, so new numbers aren't signed up for texts.
    ...(details.phone ? { phone_numbers: [{ number: details.phone }] } : {}),
  }
  const res = await actionNetworkFetch(
    ctx,
    `${EVENTS_URL}/${encodeURIComponent(eventId)}/attendances`,
    {
      method: "POST",
      body: JSON.stringify({
        person,
        triggers: { autoresponse: { enabled: true } },
      }),
    }
  )

  const attendance = (await res.json()) as ActionNetworkAttendance
  const personId = attendance["action_network:person_id"]
  if (!personId) throw new Error("Action Network didn't return a person ID")
  return { personId, attendanceId: idFrom(attendance.identifiers) }
}

const primary = <T extends { primary?: boolean }>(
  contacts?: T[]
): T | undefined =>
  contacts?.find((contact) => contact.primary) ?? contacts?.[0]

/** A remembered member's details, looked up fresh for each RSVP. */
const fetchPerson = async (
  ctx: ActionNetworkContext,
  personId: string
): Promise<RsvpDetails> => {
  const res = await actionNetworkFetch(
    ctx,
    `${PEOPLE_URL}/${encodeURIComponent(personId)}`
  )
  const person = (await res.json()) as ActionNetworkPerson
  return {
    firstName: person.given_name ?? "",
    lastName: person.family_name ?? "",
    email: primary(person.email_addresses)?.address ?? null,
    phone: primary(person.phone_numbers)?.number ?? null,
  }
}

/**
 * The RSVPs tab of an event's admin page, where organizers remove RSVPs.
 * Null if the page isn't a regular Action Network event page.
 */
const rsvpAdminUrl = (eventPageUrl: string): string | null => {
  const slug = eventPageUrl.match(EVENT_PAGE)?.[1]
  return slug
    ? `https://admin.actionnetwork.org/events/${slug}/manage#tab_delivery`
    : null
}

export {
  fetchActionNetworkEvents,
  fetchPerson,
  recordAttendance,
  rsvpAdminUrl,
  toChapterEvent,
  type ActionNetworkContext,
  type EventsPage,
}
