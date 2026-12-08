/** An Action Network event after `toChapterEvent` normalizes it. */
export interface ChapterEvent {
  /** Action Network's ID, from the `action_network:` identifier. */
  id: string
  title: string
  url: string | null
  location: string | null
  startsAt: Date
  endsAt: Date | null
  status: string
  hidden: boolean
}

/** One line of the `/events` list, `/myrsvps` or the `/rsvp` picker. */
export interface UpcomingEvent {
  /** Action Network's ID. */
  id: string
  title: string
  url: string | null
  startsAt: Date
  /** The announcement, once posted. */
  messageId: string | null
}

/** What a member gives the RSVP form. Sent to Action Network, never stored. */
export interface RsvpDetails {
  firstName: string
  lastName: string
  email: string | null
  phone: string | null
}
