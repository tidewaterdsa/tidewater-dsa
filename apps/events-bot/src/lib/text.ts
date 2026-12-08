/** Shortens to `max` characters, ending in "…", for Discord's length limits. */
const truncate = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, max - 1)}…`

/** "1 event", "2 events". */
const plural = (count: number, noun: string): string =>
  `${count} ${noun}${count === 1 ? "" : "s"}`

export { plural, truncate }
