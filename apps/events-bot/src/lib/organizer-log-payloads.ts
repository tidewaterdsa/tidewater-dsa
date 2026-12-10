import { MessageFlags } from "discord-api-types/v10"
import type { MessageBody } from "@/types"
import type { SyncOutcome } from "./run-sync"
import type { SyncChange, SyncFailure } from "./sync"
import { plural, truncate } from "./text"
import { shortLocalDate } from "./time"

// Keeps a big run, like a design change touching every post, under Discord's
// 2,000 characters.
const MAX_LINES = 15
const MAX_TITLE = 80
const MAX_REASON = 200

// Mentions still show as names; they just don't ping.
const noMentions = { parse: [] }

const changeLine = ({ title, startsAt, actions }: SyncChange): string =>
  `• **${truncate(title, MAX_TITLE)}** (${shortLocalDate(startsAt)}): ${actions.join(", ")}`

const failureLine = ({ title, reason }: SyncFailure): string =>
  `⚠️ **${truncate(title, MAX_TITLE)}** failed: ${truncate(reason, MAX_REASON)}`

/** Nothing changed, nothing failed, nothing left over: the next one replaces it. */
const isQuietRun = (outcome: SyncOutcome): boolean =>
  outcome.status === "done" &&
  outcome.report.changes.length === 0 &&
  outcome.report.failures.length === 0 &&
  !outcome.report.stoppedEarly

/**
 * One message per sync, changed or not, so a missing one means the bot has
 * stopped running. Null for a sync that didn't start because another was running.
 */
const syncLogPayload = (
  trigger: string,
  outcome: SyncOutcome
): MessageBody | null => {
  if (outcome.status === "busy") return null

  if (outcome.status !== "done") {
    const reason =
      outcome.status === "failed"
        ? outcome.reason
        : `the bot is missing settings: ${outcome.missing.join(", ")}`
    return {
      content: `❌ **Sync failed** (${trigger}): ${truncate(reason, MAX_REASON)}`,
      allowed_mentions: noMentions,
    }
  }

  const { changes, failures, stoppedEarly } = outcome.report
  const changed =
    changes.length === 0
      ? "nothing changed"
      : `${plural(changes.length, "event")} changed`
  const header =
    failures.length === 0
      ? `✅ **Sync** (${trigger}): ${changed}`
      : `⚠️ **Sync** (${trigger}): ${changed}, ${plural(failures.length, "event")} failed`
  const lines = [...changes.map(changeLine), ...failures.map(failureLine)]
  const hidden = lines.length - MAX_LINES

  return {
    content: [
      header,
      ...lines.slice(0, MAX_LINES),
      hidden > 0 ? `…and ${hidden} more` : null,
      stoppedEarly ? "⏳ Not finished; the next run carries on." : null,
    ]
      .filter((line) => line !== null)
      .join("\n"),
    allowed_mentions: noMentions,
    // Routine runs don't notify anyone, so cancellations and problems stand out.
    ...(failures.length === 0
      ? { flags: MessageFlags.SuppressNotifications }
      : {}),
  }
}

export { isQuietRun, syncLogPayload }
