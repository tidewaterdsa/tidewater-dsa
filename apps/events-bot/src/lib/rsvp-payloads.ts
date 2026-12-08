import {
  ButtonStyle,
  ComponentType,
  TextInputStyle,
  type APIActionRowComponent,
  type APIApplicationCommandOptionChoice,
  type APIButtonComponentWithCustomId,
  type APIModalInteractionResponseCallbackData,
  type APITextInputComponent,
} from "discord-api-types/v10"
import type { MessageBody, UpcomingEvent } from "@/types"
import { rsvpAdminUrl } from "./action-network"
import { discordTimestamp, shortLocalDate } from "./time"

// Discord's limits.
const MAX_MODAL_TITLE = 45
const MAX_BUTTON_LABEL = 80
const MAX_CHOICE_NAME = 100
const MAX_CANCEL_BUTTONS = 5

// Button and form IDs are "<kind>:<Action Network event ID>".
const RSVP_BUTTON = "rsvp"
const CANCEL_BUTTON = "cancel-rsvp"
const RSVP_FORM = "rsvp-form"

type RsvpProblem = "no-email" | "bad-email" | "bad-phone"

const PROBLEMS: Record<RsvpProblem, string> = {
  "no-email": "Action Network needs your email address.",
  "bad-email": "That email address doesn't look right.",
  "bad-phone": "Phone numbers need 10 digits, like 757-555-1234.",
}

const noMentions = { parse: [] }

const truncate = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, max - 1)}…`

const customId = (kind: string, eventId: string): string => `${kind}:${eventId}`

/** Splits a button or form ID back into its kind and event. */
const parseCustomId = (
  value: string
): { kind: string; eventId: string } | null => {
  const [kind, eventId] = value.split(":")
  return kind && eventId ? { kind, eventId } : null
}

const row = (
  ...buttons: APIButtonComponentWithCustomId[]
): APIActionRowComponent<APIButtonComponentWithCustomId> => ({
  type: ComponentType.ActionRow,
  components: buttons,
})

const rsvpButton = (
  eventId: string,
  label = "RSVP"
): APIButtonComponentWithCustomId => ({
  type: ComponentType.Button,
  style: ButtonStyle.Primary,
  label,
  custom_id: customId(RSVP_BUTTON, eventId),
})

const cancelButton = (
  eventId: string,
  label = "Cancel RSVP"
): APIButtonComponentWithCustomId => ({
  type: ComponentType.Button,
  style: ButtonStyle.Danger,
  label: truncate(label, MAX_BUTTON_LABEL),
  custom_id: customId(CANCEL_BUTTON, eventId),
})

const textInput = (
  id: string,
  required: boolean,
  maxLength: number,
  placeholder?: string
): APITextInputComponent => ({
  type: ComponentType.TextInput,
  custom_id: id,
  style: TextInputStyle.Short,
  required,
  max_length: maxLength,
  ...(placeholder ? { placeholder } : {}),
})

/** Discord allows five fields per form, so the email-list note goes on Email. */
const rsvpForm = (
  event: Pick<UpcomingEvent, "id" | "title">
): APIModalInteractionResponseCallbackData => ({
  custom_id: customId(RSVP_FORM, event.id),
  title: truncate(`RSVP: ${event.title}`, MAX_MODAL_TITLE),
  components: [
    {
      type: ComponentType.Label,
      label: "First name",
      component: textInput("first_name", true, 100),
    },
    {
      type: ComponentType.Label,
      label: "Last name",
      component: textInput("last_name", true, 100),
    },
    {
      type: ComponentType.Label,
      label: "Email",
      description: "New emails join the chapter's email list.",
      component: textInput("email", true, 254, "you@example.com"),
    },
    {
      type: ComponentType.Label,
      label: "Phone",
      description: "Optional.",
      component: textInput("phone", false, 20, "757-555-1234"),
    },
    {
      type: ComponentType.Label,
      label: "Remember me",
      description: "RSVP in one click next time. /forgetme turns it off.",
      component: { type: ComponentType.Checkbox, custom_id: "remember" },
    },
  ],
})

const rsvpConfirmation = (
  event: UpcomingEvent,
  { justRemembered, staging }: { justRemembered: boolean; staging: boolean }
): MessageBody => ({
  content: [
    `✅ You're going to **${event.title}** on ${discordTimestamp(event.startsAt, "F")}. See you there, Comrade! ☭🌹`,
    justRemembered
      ? "Next time it's one click. `/forgetme` turns that off."
      : null,
    "`/myrsvps` lists your RSVPs any time.",
    staging ? "_Staging: nothing was sent to Action Network._" : null,
  ]
    .filter((line) => line !== null)
    .join("\n"),
  components: [row(cancelButton(event.id))],
  allowed_mentions: noMentions,
})

const alreadyGoing = (event: UpcomingEvent): MessageBody => ({
  content: `ℹ️ You're already going to **${event.title}**.`,
  components: [row(cancelButton(event.id))],
  allowed_mentions: noMentions,
})

const notOpen = (): MessageBody => ({
  content: "This event isn't taking RSVPs any more.",
  allowed_mentions: noMentions,
})

const formProblem = (
  event: Pick<UpcomingEvent, "id">,
  problem: RsvpProblem
): MessageBody => ({
  content: `❌ ${PROBLEMS[problem]}`,
  components: [row(rsvpButton(event.id, "Try again"))],
  allowed_mentions: noMentions,
})

const rsvpFailed = (event: UpcomingEvent): MessageBody => ({
  content: `❌ Couldn't reach Action Network to RSVP you.${event.url ? ` You can RSVP on the event page instead: ${event.url}` : ""}`,
  components: [row(rsvpButton(event.id, "Try again"))],
  allowed_mentions: noMentions,
})

const rsvpCancelled = (
  event: Pick<UpcomingEvent, "title">,
  { organizersNotified }: { organizersNotified: boolean }
): MessageBody => ({
  content: organizersNotified
    ? `Your RSVP for **${event.title}** is cancelled. An organizer will take you off Action Network's list.`
    : `Your RSVP for **${event.title}** is cancelled here. To come off Action Network's list too, let an organizer know.`,
  components: [],
  allowed_mentions: noMentions,
})

const nothingToCancel = (): MessageBody => ({
  content: "You don't have an RSVP for that event.",
  components: [],
  allowed_mentions: noMentions,
})

/** Posted to the organizer log channel. Action Network's API can't remove RSVPs. */
const cancellationNotice = (
  userId: string,
  event: UpcomingEvent,
  name: string | null
): MessageBody => {
  const adminUrl = event.url ? rsvpAdminUrl(event.url) : null
  const where = adminUrl
    ? `on [the event's RSVPs tab](${adminUrl}) in Action Network.`
    : `on the RSVPs tab of the event's Manage page in Action Network.${event.url ? ` Event page: ${event.url}` : ""}`
  return {
    content: `🚫 <@${userId}>${name ? ` (${name})` : ""} cancelled their RSVP for **${event.title}** on ${discordTimestamp(event.startsAt, "F")}.\nTo take them off, tick their name and click **Remove Submissions** ${where}`,
    allowed_mentions: noMentions,
  }
}

const myRsvpsPayload = (
  events: UpcomingEvent[],
  remembered: boolean
): MessageBody => {
  const footer = remembered
    ? "One-click RSVP is on. `/forgetme` turns it off."
    : null
  const lines =
    events.length === 0
      ? ["You haven't RSVPed to anything coming up."]
      : [
          "**Your upcoming RSVPs**",
          ...events.map((event) => {
            const title = event.url
              ? `[${event.title}](${event.url})`
              : event.title
            return `• **${title}** · ${discordTimestamp(event.startsAt, "F")}`
          }),
        ]

  return {
    content: [...lines, footer].filter((line) => line !== null).join("\n"),
    components: events
      .slice(0, MAX_CANCEL_BUTTONS)
      .map((event) => row(cancelButton(event.id, `Cancel: ${event.title}`))),
    allowed_mentions: noMentions,
  }
}

const forgetMeReply = ({
  wasRemembered,
  rsvps,
}: {
  wasRemembered: boolean
  rsvps: number
}): MessageBody => ({
  content:
    wasRemembered || rsvps > 0
      ? "Done. One-click RSVP is off and the bot no longer keeps your RSVPs. Your RSVPs in Action Network stay as they are; ask an organizer if you want those removed."
      : "The bot wasn't keeping anything for you.",
  allowed_mentions: noMentions,
})

const eventChoices = (
  events: UpcomingEvent[]
): APIApplicationCommandOptionChoice<string>[] =>
  events.map((event) => ({
    name: truncate(
      `${event.title} · ${shortLocalDate(event.startsAt)}`,
      MAX_CHOICE_NAME
    ),
    value: event.id,
  }))

export {
  alreadyGoing,
  CANCEL_BUTTON,
  cancellationNotice,
  eventChoices,
  forgetMeReply,
  formProblem,
  myRsvpsPayload,
  nothingToCancel,
  notOpen,
  parseCustomId,
  RSVP_BUTTON,
  RSVP_FORM,
  rsvpButton,
  rsvpCancelled,
  rsvpConfirmation,
  rsvpFailed,
  rsvpForm,
  type RsvpProblem,
}
