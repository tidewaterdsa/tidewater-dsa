/**
 * The id a whole recurring series is customized under.
 *
 * Instances are `<series>_<date>` and "this and following" edits fork the series as
 * `<series>_R<date>`. Google ids are base32hex, so the first `_` always ends the root,
 * and a customization survives the fork.
 */
export const rootSeriesId = (recurringEventId: string): string =>
  recurringEventId.split("_")[0]

/** True for an instance id like `<series>_<date>`, false for one-off events. */
export const isRecurringInstanceId = (googleEventId: string): boolean =>
  googleEventId.includes("_")
