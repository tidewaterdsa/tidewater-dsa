import type { GoogleCalendarEventRow } from "./types"

/** Start in ms, falling back to the end when Google sent no start. */
export const eventTime = (event: GoogleCalendarEventRow): number => {
  const iso = event.startISO ?? event.endISO
  return iso ? new Date(iso).getTime() : 0
}

export const plural = (n: number, word: string): string =>
  `${n} ${word}${n === 1 ? "" : "s"}`
