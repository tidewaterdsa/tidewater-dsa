import type { RequestBudget } from "./budget"
import { createMessage } from "./discord"
import { syncLogPayload } from "./organizer-log-payloads"
import type { SyncOutcome } from "./run-sync"

interface OrganizerLogEnv {
  ORGANIZER_LOG_CHANNEL_ID?: string
  DISCORD_BOT_TOKEN?: string
}

/** Posts each sync's result to the organizer log channel. Never throws. */
const reportToOrganizers = async (
  env: OrganizerLogEnv,
  outcome: SyncOutcome,
  trigger: string,
  budget: RequestBudget
): Promise<void> => {
  const { ORGANIZER_LOG_CHANNEL_ID: channelId, DISCORD_BOT_TOKEN: token } = env
  const payload = syncLogPayload(trigger, outcome)
  if (!channelId || !token || !payload) return

  try {
    await createMessage({ token, budget }, channelId, payload)
  } catch (err) {
    const reason = err instanceof Error ? err.message : "Unknown error"
    console.error("[events-bot] organizer log failed:", reason)
  }
}

export { reportToOrganizers, type OrganizerLogEnv }
