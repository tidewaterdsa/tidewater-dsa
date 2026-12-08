import {
  ButtonStyle,
  ComponentType,
  GuildScheduledEventEntityType,
  GuildScheduledEventPrivacyLevel,
  type APIButtonComponentWithURL,
  type APIEmbedField,
} from "discord-api-types/v10"
import type {
  ChapterEvent,
  MessageBody,
  ScheduledEventBody,
  UpcomingEvent,
} from "@/types"
import { rsvpButton } from "./rsvp-payloads"
import { discordTimestamp, endOrDefault } from "./time"

const DSA_RED = 0xec1f27
const CANCELLED_GREY = 0x80848e
// Discord's limits. Going over any of them fails the whole request.
const MAX_EVENT_NAME = 100
const MAX_EVENT_LOCATION = 100
const MAX_EVENT_DESCRIPTION = 1000
const MAX_EMBED_TITLE = 256
const MAX_FIELD_VALUE = 1024
const MAX_BUTTON_URL = 512
const MAX_LIST_TITLE = 100
// Embed footers don't render markdown, so plain slashes.
const ANNOUNCEMENT_HINT =
  "Type /events-help to see everything the bot does, or /myrsvps for your RSVPs"
const EVENTS_LIST_HINT =
  "RSVP with the button on each announcement, or with /rsvp"

/** Where an event's Discord event and announcement live, once they exist. */
interface PostLinks {
  guildId: string
  channelId: string
  discordEventId: string | null
  messageId: string | null
}

const truncate = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, max - 1)}…`

const messageUrl = (links: PostLinks): string | null =>
  links.messageId
    ? `https://discord.com/channels/${links.guildId}/${links.channelId}/${links.messageId}`
    : null

const discordEventUrl = (links: PostLinks): string | null =>
  links.discordEventId
    ? `https://discord.com/events/${links.guildId}/${links.discordEventId}`
    : null

const calendarDate = (date: Date): string =>
  date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "")

/** Drops details, then location, to fit a link button; null if it still doesn't. */
const googleCalendarUrl = (event: ChapterEvent): string | null => {
  const end = endOrDefault(event.startsAt, event.endsAt)
  const base = {
    action: "TEMPLATE",
    text: event.title,
    dates: `${calendarDate(event.startsAt)}/${calendarDate(end)}`,
  }
  const attempts = [
    { ...base, location: event.location ?? "", details: event.url ?? "" },
    { ...base, location: event.location ?? "" },
    base,
  ]

  for (const params of attempts) {
    const url = `https://calendar.google.com/calendar/render?${new URLSearchParams(params)}`
    if (url.length <= MAX_BUTTON_URL) return url
  }
  return null
}

const linkButton = (label: string, url: string): APIButtonComponentWithURL => ({
  type: ComponentType.Button,
  style: ButtonStyle.Link,
  label,
  url,
})

// Required for external events, and capped at 100 characters.
const scheduledEventLocation = (event: ChapterEvent): string => {
  if (event.location) return truncate(event.location, MAX_EVENT_LOCATION)
  if (event.url && event.url.length <= MAX_EVENT_LOCATION) return event.url
  return "See event details"
}

const scheduledEventPayload = (
  event: ChapterEvent,
  links: PostLinks
): ScheduledEventBody => {
  const announcement = messageUrl(links)
  const description = [
    event.url ? `Event page: ${event.url}` : null,
    announcement ? `RSVP in Discord: ${announcement}` : null,
  ]
    .filter((line): line is string => line !== null)
    .join("\n")

  return {
    name: truncate(event.title, MAX_EVENT_NAME),
    description: truncate(description, MAX_EVENT_DESCRIPTION),
    privacy_level: GuildScheduledEventPrivacyLevel.GuildOnly,
    entity_type: GuildScheduledEventEntityType.External,
    entity_metadata: { location: scheduledEventLocation(event) },
    scheduled_start_time: event.startsAt.toISOString(),
    scheduled_end_time: endOrDefault(
      event.startsAt,
      event.endsAt
    ).toISOString(),
  }
}

/** RSVP first, then links to the event page, Google Calendar and the Discord event. */
const eventButtons = (
  event: ChapterEvent,
  links: PostLinks
): MessageBody["components"] => {
  const calendarUrl = googleCalendarUrl(event)
  const eventUrl = discordEventUrl(links)
  const buttons = [
    rsvpButton(event.id),
    event.url && event.url.length <= MAX_BUTTON_URL
      ? linkButton("Event page", event.url)
      : null,
    calendarUrl ? linkButton("Add to Google Calendar", calendarUrl) : null,
    eventUrl ? linkButton("Discord event", eventUrl) : null,
  ].filter((button) => button !== null)

  return [{ type: ComponentType.ActionRow, components: buttons }]
}

const announcementPayload = (
  event: ChapterEvent,
  links: PostLinks
): MessageBody => {
  const fields: APIEmbedField[] = [
    {
      name: "When",
      value: `${discordTimestamp(event.startsAt, "F")} (${discordTimestamp(event.startsAt, "R")})`,
    },
  ]
  if (event.location) {
    fields.push({
      name: "Where",
      value: truncate(event.location, MAX_FIELD_VALUE),
    })
  }

  return {
    content: "Comrades! ☭🌹 A new event has been created!",
    embeds: [
      {
        title: truncate(event.title, MAX_EMBED_TITLE),
        url: event.url ?? undefined,
        color: DSA_RED,
        fields,
        footer: { text: ANNOUNCEMENT_HINT },
      },
    ],
    components: eventButtons(event, links),
    // Titles come from Action Network; don't let one ping @everyone.
    allowed_mentions: { parse: [] },
  }
}

/** The old bot's reminder wording, with buttons in place of `!rsvp` and raw links. */
const reminderPayload = (
  event: ChapterEvent,
  kind: "week" | "day",
  links: PostLinks
): MessageBody => ({
  content:
    kind === "week"
      ? `Comrades! ☭🌹 Reminder, **${event.title}** is happening in a week on ${discordTimestamp(event.startsAt, "F")}, please RSVP if you plan on attending!`
      : `Comrades! ☭🌹 **${event.title}** is happening today at ${discordTimestamp(event.startsAt, "t")}! Don't forget to RSVP if you are going!`,
  components: eventButtons(event, links),
  allowed_mentions: { parse: [] },
})

const cancelledAnnouncementPayload = (event: ChapterEvent): MessageBody => ({
  content: "❌ **Cancelled**",
  embeds: [
    {
      title: truncate(`Cancelled: ${event.title}`, MAX_EMBED_TITLE),
      url: event.url ?? undefined,
      color: CANCELLED_GREY,
      description: "This event has been cancelled.",
    },
  ],
  components: [],
  allowed_mentions: { parse: [] },
})

// Brackets in a title would end the masked link early.
const escapeBrackets = (text: string): string => text.replace(/[[\]]/g, "\\$&")

const upcomingEventsPayload = (
  events: UpcomingEvent[],
  guildId: string,
  channelId: string
): MessageBody => {
  if (events.length === 0) {
    return {
      content: "No upcoming events right now.",
      allowed_mentions: { parse: [] },
    }
  }

  const lines = events.map((event) => {
    const title = escapeBrackets(truncate(event.title, MAX_LIST_TITLE))
    const heading = event.url ? `**[${title}](${event.url})**` : `**${title}**`
    const post = messageUrl({
      guildId,
      channelId,
      discordEventId: null,
      messageId: event.messageId,
    })
    const when = `${discordTimestamp(event.startsAt, "F")} (${discordTimestamp(event.startsAt, "R")})`
    return `${heading}\n${when}${post ? ` · [Announcement](${post})` : ""}`
  })

  return {
    embeds: [
      {
        title: "Upcoming events",
        color: DSA_RED,
        description: lines.join("\n\n"),
        footer: { text: EVENTS_LIST_HINT },
      },
    ],
    allowed_mentions: { parse: [] },
  }
}

export {
  announcementPayload,
  cancelledAnnouncementPayload,
  DSA_RED,
  reminderPayload,
  scheduledEventPayload,
  upcomingEventsPayload,
  type PostLinks,
}
