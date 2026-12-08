import { describe, expect, it } from "vitest"
import type { ChapterEvent } from "@/types"
import { COMMANDS } from "@/lib/commands"
import {
  announcementPayload,
  scheduledEventPayload,
  upcomingEventsPayload,
} from "@/lib/payloads"
import { isPostingHour } from "@/lib/time"

const links = {
  guildId: "guild-1",
  channelId: "channel-1",
  discordEventId: "event-1",
  messageId: "message-1",
}

const anEvent = (overrides: Partial<ChapterEvent> = {}): ChapterEvent => ({
  id: "an-1",
  title: "Chapter meeting",
  url: "https://actionnetwork.org/events/chapter-meeting",
  location: null,
  startsAt: new Date("2026-12-10T00:00:00Z"),
  endsAt: null,
  status: "confirmed",
  hidden: false,
  ...overrides,
})

const buttonUrls = (event: ChapterEvent): string[] =>
  JSON.stringify(announcementPayload(event, links).components)
    .match(/"url":"[^"]+"/g)
    ?.map((match) => match.slice(7, -1)) ?? []

describe("scheduledEventPayload", () => {
  it("keeps the name and location within Discord's 100 characters", () => {
    const payload = scheduledEventPayload(
      anEvent({ title: "T".repeat(150), location: "L".repeat(150) }),
      links
    )
    expect(payload.name).toHaveLength(100)
    expect(payload.entity_metadata?.location).toHaveLength(100)
  })

  it("falls back to the event page, then a placeholder, for location", () => {
    expect(
      scheduledEventPayload(anEvent(), links).entity_metadata?.location
    ).toBe("https://actionnetwork.org/events/chapter-meeting")
    const longUrl = `https://actionnetwork.org/events/${"x".repeat(120)}`
    expect(
      scheduledEventPayload(anEvent({ url: longUrl }), links).entity_metadata
        ?.location
    ).toBe("See event details")
  })

  it("defaults to two hours when Action Network has no end time", () => {
    expect(scheduledEventPayload(anEvent(), links).scheduled_end_time).toBe(
      "2026-12-10T02:00:00.000Z"
    )
  })
})

describe("announcementPayload", () => {
  it("leads with an RSVP button for the event", () => {
    const [row] = announcementPayload(anEvent(), links).components ?? []
    expect(JSON.stringify(row)).toMatch(
      /^\{"type":1,"components":\[\{[^}]*"custom_id":"rsvp:an-1"/
    )
  })

  it("never lets an event title ping anyone", () => {
    const payload = announcementPayload(
      anEvent({ title: "@everyone come out" }),
      links
    )
    expect(payload.allowed_mentions).toEqual({ parse: [] })
  })

  it("keeps every button link within Discord's 512 characters", () => {
    const urls = buttonUrls(
      anEvent({ title: "Long ".repeat(80), location: "Far ".repeat(80) })
    )
    expect(urls.length).toBeGreaterThan(0)
    for (const url of urls) expect(url.length).toBeLessThanOrEqual(512)
  })
})

describe("command hints", () => {
  it("only point members to commands that exist", () => {
    const listed = upcomingEventsPayload(
      [
        {
          id: "an-1",
          title: "Chapter meeting",
          url: null,
          startsAt: new Date("2026-12-10T00:00:00Z"),
          messageId: null,
        },
      ],
      "guild-1",
      "channel-1"
    )
    const hints = [announcementPayload(anEvent(), links), listed].map(
      (payload) => payload.embeds?.[0].footer?.text ?? ""
    )
    const named = hints.flatMap((hint) => hint.match(/\/[\w-]+/g) ?? [])
    const registered = COMMANDS.map((command) => `/${command.name}`)

    expect(named).toEqual(
      expect.arrayContaining(["/events-help", "/myrsvps", "/rsvp"])
    )
    for (const name of named) expect(registered).toContain(name)
  })
})

describe("isPostingHour", () => {
  it("posts from 8am until 9pm Eastern", () => {
    expect(isPostingHour(new Date("2026-12-07T12:59:00Z"))).toBe(false)
    expect(isPostingHour(new Date("2026-12-07T13:00:00Z"))).toBe(true)
    expect(isPostingHour(new Date("2026-12-08T01:59:00Z"))).toBe(true)
    expect(isPostingHour(new Date("2026-12-08T02:00:00Z"))).toBe(false)
  })
})
