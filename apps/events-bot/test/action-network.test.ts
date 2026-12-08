import { afterEach, describe, expect, it, vi } from "vitest"
import {
  fetchActionNetworkEvents,
  rsvpAdminUrl,
  toChapterEvent,
  type EventsPage,
} from "@/lib/action-network"
import { createBudget } from "@/lib/budget"
import type { ActionNetworkEvent } from "@/types"

const SINCE = new Date("2026-12-07T17:00:00Z")
// A day before SINCE, in New York.
const FIRST_PAGE =
  "https://actionnetwork.org/api/v2/events?filter=start_date%20gt%20'2026-12-06'"
const SECOND_PAGE = "https://actionnetwork.org/api/v2/events?page=2"

const anEvent = (overrides: ActionNetworkEvent = {}): ActionNetworkEvent => ({
  identifiers: ["action_network:abc-123", "osdi:something-else"],
  title: "Chapter meeting",
  browser_url: "https://actionnetwork.org/events/chapter-meeting",
  start_date: "2026-12-09T19:00:00Z",
  status: "confirmed",
  ...overrides,
})

const page = (events: ActionNetworkEvent[], next?: string): EventsPage => ({
  _embedded: { "osdi:events": events },
  _links: next ? { next: { href: next } } : {},
})

/** Serves each URL's page, or that status code. */
const stubPages = (pages: Record<string, EventsPage | number>) => {
  const requested: string[] = []
  vi.stubGlobal("fetch", async (input: string) => {
    requested.push(input)
    const body = pages[input]
    return typeof body === "number"
      ? new Response("error", { status: body })
      : Response.json(body)
  })
  return requested
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("toChapterEvent", () => {
  it("reads start times as New York wall-clock time, across DST", () => {
    expect(toChapterEvent(anEvent())?.startsAt.toISOString()).toBe(
      "2026-12-10T00:00:00.000Z"
    )
    expect(
      toChapterEvent(
        anEvent({ start_date: "2026-07-04T19:00:00Z" })
      )?.startsAt.toISOString()
    ).toBe("2026-07-04T23:00:00.000Z")
  })

  it("takes the Action Network ID from the identifiers", () => {
    expect(toChapterEvent(anEvent())?.id).toBe("abc-123")
  })

  it("skips events it can't schedule", () => {
    expect(toChapterEvent(anEvent({ identifiers: ["osdi:x"] }))).toBeNull()
    expect(toChapterEvent(anEvent({ start_date: undefined }))).toBeNull()
    expect(toChapterEvent(anEvent({ title: "  " }))).toBeNull()
  })

  it("flags hidden events and keeps their status", () => {
    const event = toChapterEvent(
      anEvent({ "action_network:hidden": true, status: "cancelled" })
    )
    expect(event).toMatchObject({ hidden: true, status: "cancelled" })
  })

  it("builds a location from venue, street and city", () => {
    const event = toChapterEvent(
      anEvent({
        location: {
          venue: "Union Hall",
          address_lines: ["123 Main St"],
          locality: "Norfolk",
        },
      })
    )
    expect(event?.location).toBe("Union Hall, 123 Main St, Norfolk")
    expect(toChapterEvent(anEvent())?.location).toBeNull()
  })
})

describe("fetchActionNetworkEvents", () => {
  it("asks only for events starting from the day before `since`", async () => {
    const requested = stubPages({ [FIRST_PAGE]: page([anEvent()]) })

    await fetchActionNetworkEvents({
      apiKey: "key",
      budget: createBudget(10),
      since: SINCE,
    })

    expect(requested).toEqual([FIRST_PAGE])
  })

  it("follows every page and counts each one against the budget", async () => {
    stubPages({
      [FIRST_PAGE]: page([anEvent()], SECOND_PAGE),
      [SECOND_PAGE]: page([
        anEvent({ identifiers: ["action_network:def-456"] }),
      ]),
    })
    const budget = createBudget(10)

    const events = await fetchActionNetworkEvents({
      apiKey: "key",
      budget,
      since: SINCE,
    })

    expect(events.map((event) => event.id)).toEqual(["abc-123", "def-456"])
    expect(budget.used).toBe(2)
  })

  it("only sends the key to Action Network", async () => {
    const requested = stubPages({
      [FIRST_PAGE]: page([anEvent()], "https://example.com/steal"),
    })

    await expect(
      fetchActionNetworkEvents({
        apiKey: "key",
        budget: createBudget(10),
        since: SINCE,
      })
    ).rejects.toThrow("Refusing")
    expect(requested).toEqual([FIRST_PAGE])
  })

  it("fails outright if any page fails", async () => {
    stubPages({
      [FIRST_PAGE]: page([anEvent()], SECOND_PAGE),
      [SECOND_PAGE]: 500,
    })

    await expect(
      fetchActionNetworkEvents({
        apiKey: "key",
        budget: createBudget(10),
        since: SINCE,
      })
    ).rejects.toThrow("500")
  })
})

describe("rsvpAdminUrl", () => {
  it("points organizers to the RSVPs tab of the event's admin page", () => {
    expect(
      rsvpAdminUrl("https://actionnetwork.org/events/southside-weekly-social-4")
    ).toBe(
      "https://admin.actionnetwork.org/events/southside-weekly-social-4/manage#tab_delivery"
    )
    expect(
      rsvpAdminUrl(
        "https://actionnetwork.org/events/chapter-meeting?source=discord"
      )
    ).toBe(
      "https://admin.actionnetwork.org/events/chapter-meeting/manage#tab_delivery"
    )
  })

  it("gives up on pages that aren't Action Network events", () => {
    expect(
      rsvpAdminUrl("https://example.org/events/chapter-meeting")
    ).toBeNull()
    expect(
      rsvpAdminUrl("https://actionnetwork.org/petitions/save-the-bay")
    ).toBeNull()
  })
})
