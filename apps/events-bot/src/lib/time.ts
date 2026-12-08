import { formatInTimeZone, fromZonedTime } from "date-fns-tz"

const TIME_ZONE = "America/New_York"
const DEFAULT_DURATION_MS = 2 * 60 * 60 * 1000
// Eastern hours new announcements can post in. Edits and take-downs ignore it.
const POSTING_HOURS = { from: 8, until: 21 }

/** Action Network sends local wall-clock time with a trailing "Z". */
const parseActionNetworkTime = (value: string): Date | null => {
  const date = fromZonedTime(value.replace(/Z$/, ""), TIME_ZONE)
  return Number.isNaN(date.getTime()) ? null : date
}

const endOrDefault = (startsAt: Date, endsAt: Date | null): Date =>
  endsAt ?? new Date(startsAt.getTime() + DEFAULT_DURATION_MS)

/** "Thu Dec 10" in New York, for the `/rsvp` picker, which can't use Discord timestamps. */
const shortLocalDate = (date: Date): string =>
  formatInTimeZone(date, TIME_ZONE, "EEE MMM d")

/** YYYY-MM-DD in New York. */
const localDate = (date: Date): string =>
  formatInTimeZone(date, TIME_ZONE, "yyyy-MM-dd")

const localHour = (date: Date): number =>
  Number(formatInTimeZone(date, TIME_ZONE, "H"))

/** Whole calendar days from `from` to `to` in New York: 0 is the same day. */
const localDaysBetween = (from: Date, to: Date): number =>
  Math.round(
    (Date.parse(localDate(to)) - Date.parse(localDate(from))) / 86_400_000
  )

const isPostingHour = (date: Date): boolean => {
  const hour = localHour(date)
  return hour >= POSTING_HOURS.from && hour < POSTING_HOURS.until
}

/** Discord renders these in each reader's own time zone. "t" is the time alone. */
const discordTimestamp = (date: Date, style: "F" | "R" | "t"): string =>
  `<t:${Math.floor(date.getTime() / 1000)}:${style}>`

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms))

export {
  discordTimestamp,
  endOrDefault,
  isPostingHour,
  POSTING_HOURS,
  localDate,
  localDaysBetween,
  localHour,
  parseActionNetworkTime,
  shortLocalDate,
  sleep,
  TIME_ZONE,
}
