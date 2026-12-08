import {
  ComponentType,
  InteractionResponseType,
  MessageFlags,
  type APIInteractionResponse,
  type APIModalSubmission,
  type ModalSubmitComponent,
} from "discord-api-types/v10"
import type { MessageBody, RsvpDetails, UpcomingEvent } from "@/types"
import { fetchPerson, recordAttendance } from "./action-network"
import { createBudget } from "./budget"
import type { Db } from "./db"
import { createMessage, editOriginalResponse } from "./discord"
import { loadEvent, loadUpcomingEvents, type StoredEvent } from "./events-store"
import {
  alreadyGoing,
  cancellationNotice,
  eventChoices,
  forgetMeReply,
  formProblem,
  myRsvpsPayload,
  nothingToCancel,
  notOpen,
  rsvpCancelled,
  rsvpConfirmation,
  rsvpFailed,
  rsvpForm,
  type RsvpProblem,
} from "./rsvp-payloads"
import {
  deleteRsvp,
  findMember,
  findRsvp,
  forgetMember,
  loadMemberRsvps,
  rememberMember,
  saveRsvp,
  touchMember,
  type RsvpRow,
} from "./rsvp-store"
import type { SyncEnv } from "./run-sync"

const MAX_CHOICES = 25
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

interface RsvpEnv extends SyncEnv {
  /** Only "production" sends RSVPs to Action Network. */
  ENVIRONMENT?: string
  /** Private channel for cancellation notices. Optional. */
  ORGANIZER_LOG_CHANNEL_ID?: string
  /** Role pinged on cancellation notices. Optional. */
  ORGANIZER_ROLE_ID?: string
}

/** One member's interaction: who, where to reply, and how to keep working after replying. */
interface RsvpContext {
  env: RsvpEnv
  db: Db
  userId: string
  applicationId: string
  interactionToken: string
  now: Date
  waitUntil: (promise: Promise<void>) => void
}

/** A remembered member, or details someone just typed into the form. */
type Attendee =
  | { personId: string }
  | { details: RsvpDetails; remember: boolean }

interface FormFields {
  text: Map<string, string>
  remember: boolean
}

// Staging and local runs have no Action Network test mode, and RSVPs can't be deleted.
const sendsToActionNetwork = (env: RsvpEnv): boolean =>
  env.ENVIRONMENT === "production"

const privateReply = (body: MessageBody): APIInteractionResponse => ({
  type: InteractionResponseType.ChannelMessageWithSource,
  data: { ...body, flags: MessageFlags.Ephemeral },
})

const thinkingPrivately: APIInteractionResponse = {
  type: InteractionResponseType.DeferredChannelMessageWithSource,
  data: { flags: MessageFlags.Ephemeral },
}

const editReply = (rsvp: RsvpContext, body: MessageBody) =>
  editOriginalResponse(
    { token: rsvp.env.DISCORD_BOT_TOKEN ?? "", budget: createBudget(2) },
    rsvp.applicationId,
    rsvp.interactionToken,
    body
  )

const actionNetwork = (env: RsvpEnv) => ({
  apiKey: env.ACTION_NETWORK_API_KEY ?? "",
  budget: createBudget(4),
})

const toUpcoming = (event: StoredEvent): UpcomingEvent => ({
  id: event.an_id,
  title: event.title,
  url: event.url,
  startsAt: new Date(event.starts_at),
  messageId: event.message_id,
})

/** The event, if it's listed and hasn't started. */
const openEvent = async (
  rsvp: RsvpContext,
  eventId: string
): Promise<UpcomingEvent | null> => {
  const event = await loadEvent(rsvp.db, eventId)
  if (!event || event.state !== "listed") return null
  return new Date(event.starts_at) > rsvp.now ? toUpcoming(event) : null
}

const readForm = (submission: APIModalSubmission): FormFields => {
  const fields: ModalSubmitComponent[] = submission.components.flatMap(
    (component) => {
      if (component.type === ComponentType.Label) return [component.component]
      if (component.type === ComponentType.ActionRow)
        return component.components
      return []
    }
  )

  const text = new Map<string, string>()
  let remember = false
  for (const field of fields) {
    if (field.type === ComponentType.TextInput) {
      text.set(field.custom_id, field.value.trim())
    }
    if (
      field.type === ComponentType.Checkbox &&
      field.custom_id === "remember"
    ) {
      remember = field.value
    }
  }
  return { text, remember }
}

/** 10 digits, with or without a leading 1. Null if it's anything else. */
const normalizePhone = (raw: string): string | null => {
  const digits = raw.replace(/\D/g, "")
  if (digits.length === 10) return digits
  return digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : null
}

const checkDetails = (
  fields: FormFields
): { details: RsvpDetails } | { problem: RsvpProblem } => {
  const email = fields.text.get("email") || null
  const rawPhone = fields.text.get("phone") || null
  const phone = rawPhone ? normalizePhone(rawPhone) : null

  // The form requires it too; this catches anything that skips the form.
  if (!email) return { problem: "no-email" }
  if (!EMAIL.test(email)) return { problem: "bad-email" }
  if (rawPhone && !phone) return { problem: "bad-phone" }

  return {
    details: {
      firstName: fields.text.get("first_name") ?? "",
      lastName: fields.text.get("last_name") ?? "",
      email,
      phone,
    },
  }
}

const completeRsvp = async (
  rsvp: RsvpContext,
  event: UpcomingEvent,
  attendee: Attendee
): Promise<void> => {
  const { env, db, userId, now } = rsvp
  const live = sendsToActionNetwork(env)
  try {
    let recorded = {
      personId: `staging:${userId}`,
      attendanceId: null as string | null,
    }
    if (live) {
      const ctx = actionNetwork(env)
      const details =
        "details" in attendee
          ? attendee.details
          : await fetchPerson(ctx, attendee.personId)
      recorded = await recordAttendance(ctx, event.id, details)
    }

    await saveRsvp(db, {
      discord_id: userId,
      an_event_id: event.id,
      an_person_id: recorded.personId,
      an_attendance_id: recorded.attendanceId,
      created_at: now.toISOString(),
    })

    const justRemembered = "details" in attendee && attendee.remember
    if (justRemembered) {
      await rememberMember(db, userId, recorded.personId, now)
    } else if ("personId" in attendee) {
      await touchMember(db, userId, now)
    }

    await editReply(
      rsvp,
      rsvpConfirmation(event, { justRemembered, staging: !live })
    )
  } catch (err) {
    const reason = err instanceof Error ? err.message : "Unknown error"
    console.error(`[events-bot] RSVP to ${event.id} failed:`, reason)
    await editReply(rsvp, rsvpFailed(event)).catch(() => undefined)
  }
}

/** Posts the cancellation for organizers. False if there's no channel set. */
const notifyOrganizers = async (
  rsvp: RsvpContext,
  event: UpcomingEvent,
  row: RsvpRow
): Promise<boolean> => {
  const { env } = rsvp
  const channelId = env.ORGANIZER_LOG_CHANNEL_ID
  if (!channelId) return false

  let name: string | null = null
  if (sendsToActionNetwork(env) && row.an_person_id) {
    try {
      const person = await fetchPerson(actionNetwork(env), row.an_person_id)
      name = `${person.firstName} ${person.lastName}`.trim() || null
    } catch {
      // The Discord mention is enough to go on.
    }
  }

  await createMessage(
    { token: env.DISCORD_BOT_TOKEN ?? "", budget: createBudget(2) },
    channelId,
    cancellationNotice(rsvp.userId, event, name, env.ORGANIZER_ROLE_ID || null)
  )
  return true
}

const finishCancel = async (rsvp: RsvpContext, eventId: string) => {
  try {
    const row = await deleteRsvp(rsvp.db, rsvp.userId, eventId)
    const event = row ? await loadEvent(rsvp.db, eventId) : null
    if (!row || !event) {
      await editReply(rsvp, nothingToCancel())
      return
    }

    const upcoming = toUpcoming(event)
    const organizersNotified = await notifyOrganizers(rsvp, upcoming, row)
    await editReply(rsvp, rsvpCancelled(upcoming, { organizersNotified }))
  } catch (err) {
    const reason = err instanceof Error ? err.message : "Unknown error"
    console.error(`[events-bot] cancelling RSVP to ${eventId} failed:`, reason)
  }
}

/** RSVP button or /rsvp: one click if remembered, otherwise the form. */
const startRsvp = async (
  rsvp: RsvpContext,
  eventId: string
): Promise<APIInteractionResponse> => {
  const event = await openEvent(rsvp, eventId)
  if (!event) return privateReply(notOpen())
  if (await findRsvp(rsvp.db, rsvp.userId, event.id)) {
    return privateReply(alreadyGoing(event))
  }

  const member = await findMember(rsvp.db, rsvp.userId)
  if (!member) {
    return { type: InteractionResponseType.Modal, data: rsvpForm(event) }
  }

  // Action Network can take longer than Discord's 3 seconds.
  rsvp.waitUntil(completeRsvp(rsvp, event, { personId: member.an_person_id }))
  return thinkingPrivately
}

const submitRsvpForm = async (
  rsvp: RsvpContext,
  eventId: string,
  submission: APIModalSubmission
): Promise<APIInteractionResponse> => {
  const event = await openEvent(rsvp, eventId)
  if (!event) return privateReply(notOpen())

  const fields = readForm(submission)
  const checked = checkDetails(fields)
  if ("problem" in checked)
    return privateReply(formProblem(event, checked.problem))

  rsvp.waitUntil(
    completeRsvp(rsvp, event, {
      details: checked.details,
      remember: fields.remember,
    })
  )
  return thinkingPrivately
}

/** Cancel buttons edit the message they're on once the cancellation is done. */
const cancelRsvp = (
  rsvp: RsvpContext,
  eventId: string
): APIInteractionResponse => {
  rsvp.waitUntil(finishCancel(rsvp, eventId))
  return { type: InteractionResponseType.DeferredMessageUpdate }
}

const myRsvps = async (rsvp: RsvpContext): Promise<APIInteractionResponse> => {
  const events = await loadMemberRsvps(rsvp.db, rsvp.userId, rsvp.now)
  const member = await findMember(rsvp.db, rsvp.userId)
  return privateReply(myRsvpsPayload(events, member !== null))
}

const forgetMe = async (rsvp: RsvpContext): Promise<APIInteractionResponse> =>
  privateReply(forgetMeReply(await forgetMember(rsvp.db, rsvp.userId)))

/** Suggestions while typing /rsvp's event name. */
const rsvpChoices = async (
  db: Db,
  now: Date,
  typed: string
): Promise<APIInteractionResponse> => ({
  type: InteractionResponseType.ApplicationCommandAutocompleteResult,
  data: {
    choices: eventChoices(
      await loadUpcomingEvents(db, now, MAX_CHOICES, typed)
    ),
  },
})

export {
  cancelRsvp,
  forgetMe,
  myRsvps,
  rsvpChoices,
  startRsvp,
  submitRsvpForm,
  type RsvpContext,
  type RsvpEnv,
}
