import type { APIEmbedField } from "discord-api-types/v10"
import type { MessageBody } from "@/types"
import { DSA_RED } from "./payloads"

interface HelpOptions {
  eventsChannelId: string | null
  /** Only for members who can run /sync. */
  organizer: { admin: boolean; logChannelId: string | null } | null
}

const memberFields = (eventsChannelId: string | null): APIEmbedField[] => [
  {
    name: "📅 What's coming up",
    value: `New events are posted in ${eventsChannelId ? `<#${eventsChannelId}>` : "the events channel"}. \`/events\` lists the next ten, just for you.`,
  },
  {
    name: "✋ RSVP",
    value:
      "Press **RSVP** on an event's post, or type `/rsvp` and start typing the event's name. The first time, a short form asks for your name and email, and optionally your phone number. New emails join the chapter's email list. Tick **Remember me** and next time it's one click.",
  },
  {
    name: "📋 Your RSVPs",
    value:
      "`/myrsvps` lists your upcoming RSVPs, with a button to cancel each one.",
  },
  {
    name: "🗓️ Calendars and reminders",
    value:
      "Each post has **Add to Google Calendar** and **Discord event** buttons. Mark the Discord event **Interested** and Discord lets you know when it starts.",
  },
  {
    name: "🔒 Your info",
    value:
      "The bot doesn't keep your name, email or phone number; they go straight to Action Network. `/forgetme` turns off one-click RSVP and clears what the bot does keep.",
  },
]

const organizerField = ({
  admin,
  logChannelId,
}: NonNullable<HelpOptions["organizer"]>): APIEmbedField => ({
  name: "🛠️ For organizers",
  value: [
    "The bot checks Action Network every hour. `/sync` checks right away and tells you what changed.",
    "Action Network is the source of truth: edit, hide or cancel an event there and the bot follows. An event deleted by hand in Discord comes back.",
    logChannelId
      ? `<#${logChannelId}> shows every sync's result, hourly, plus cancelled RSVPs to remove in Action Network.`
      : null,
    admin
      ? "Admins can let others use `/sync` under Server Settings → Integrations → the bot."
      : null,
  ]
    .filter((line) => line !== null)
    .join("\n\n"),
})

const helpPayload = ({
  eventsChannelId,
  organizer,
}: HelpOptions): MessageBody => ({
  embeds: [
    {
      title: "How to use the events bot",
      color: DSA_RED,
      fields: [
        ...memberFields(eventsChannelId),
        ...(organizer ? [organizerField(organizer)] : []),
      ],
    },
  ],
  allowed_mentions: { parse: [] },
})

export { helpPayload }
