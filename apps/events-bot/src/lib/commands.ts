import {
  ApplicationCommandOptionType,
  ApplicationCommandType,
} from "discord-api-types/v10"
import type { CommandsBody } from "@/types"
import { getState, setState } from "./bot-state"
import { createBudget, type RequestBudget } from "./budget"
import type { Db } from "./db"
import { putGuildCommands } from "./discord"
import { fingerprint } from "./fingerprint"
import type { SyncOutcome } from "./run-sync"

const COMMANDS_STATE_KEY = "commands_fingerprint"
// Admins' choices of who can use /sync are keyed by its ID.
const SYNC_COMMAND_ID_KEY = "sync_command_id"

const COMMANDS: CommandsBody = [
  {
    type: ApplicationCommandType.ChatInput,
    name: "events",
    description: "List upcoming chapter events",
  },
  {
    type: ApplicationCommandType.ChatInput,
    name: "events-help",
    description: "How to use the events bot",
  },
  {
    type: ApplicationCommandType.ChatInput,
    name: "rsvp",
    description: "RSVP to an upcoming event",
    options: [
      {
        type: ApplicationCommandOptionType.String,
        name: "event",
        description: "Start typing the event's name",
        required: true,
        autocomplete: true,
      },
    ],
  },
  {
    type: ApplicationCommandType.ChatInput,
    name: "myrsvps",
    description: "See and cancel your RSVPs",
  },
  {
    type: ApplicationCommandType.ChatInput,
    name: "forgetme",
    description:
      "Turn off one-click RSVP and clear what the bot keeps about you",
  },
  {
    type: ApplicationCommandType.ChatInput,
    name: "sync",
    description: "Pull the latest events from Action Network now",
    // Admins only until an admin grants it under Server Settings → Integrations.
    default_member_permissions: "0",
  },
]

interface CommandsEnv {
  EVENTS_DB?: Db
  DISCORD_APPLICATION_ID?: string
  DISCORD_GUILD_ID?: string
  DISCORD_BOT_TOKEN?: string
}

type RegisterResult = "registered" | "unchanged" | "not-configured"

const plural = (count: number, noun: string): string =>
  `${count} ${noun}${count === 1 ? "" : "s"}`

/** Registers the slash commands when their definitions or the server change. */
const registerCommands = async (
  env: CommandsEnv,
  budget: RequestBudget = createBudget(2)
): Promise<RegisterResult> => {
  const {
    EVENTS_DB: db,
    DISCORD_APPLICATION_ID: applicationId,
    DISCORD_GUILD_ID: guildId,
    DISCORD_BOT_TOKEN: token,
  } = env
  if (!db || !applicationId || !guildId || !token) return "not-configured"

  const print = await fingerprint({ applicationId, guildId, COMMANDS })
  if ((await getState(db, COMMANDS_STATE_KEY)) === print) return "unchanged"

  const ctx = { token, budget }
  const registered = await putGuildCommands(
    ctx,
    applicationId,
    guildId,
    COMMANDS
  )
  const sync = registered.find((command) => command.name === "sync")
  if (sync) await setState(db, SYNC_COMMAND_ID_KEY, sync.id)
  await setState(db, COMMANDS_STATE_KEY, print)
  return "registered"
}

/** Registers if needed. Logs instead of throwing, so whatever runs next still does. */
const refreshCommands = async (
  env: CommandsEnv,
  budget?: RequestBudget
): Promise<boolean> => {
  try {
    const registered = (await registerCommands(env, budget)) === "registered"
    if (registered) console.log("[events-bot] slash commands registered")
    return registered
  } catch (err) {
    const reason = err instanceof Error ? err.message : "Unknown error"
    console.error("[events-bot] command registration failed:", reason)
    return false
  }
}

/** The private reply `/sync` edits in once the sync finishes. */
const syncSummary = (outcome: SyncOutcome): string => {
  if (outcome.status === "busy") {
    return "⏳ A sync is already running. Try again in a minute."
  }
  if (outcome.status === "not-configured") {
    return `❌ The bot is missing settings: ${outcome.missing.join(", ")}.`
  }
  if (outcome.status === "failed") return `❌ Sync failed: ${outcome.reason}`

  const { report } = outcome
  const counts: [number, string][] = [
    [report.created, "new"],
    [report.posted, "announced"],
    [report.updated, "updated"],
    [report.cancelled, "cancelled"],
    [report.removed, "taken down"],
    [report.adopted, "taken over from the old bot"],
    [report.duplicatesDeleted, "duplicates deleted"],
  ]
  const changes = counts
    .filter(([count]) => count > 0)
    .map(([count, label]) => `${count} ${label}`)

  const lines = [
    `✅ Sync complete: ${changes.length > 0 ? changes.join(", ") : "nothing changed"}.`,
  ]
  if (report.failed > 0) {
    lines.push(
      `⚠️ ${plural(report.failed, "event")} failed; details are in the Worker logs.`
    )
  }
  if (report.stoppedEarly) {
    lines.push(
      "⏳ Not finished: it stops early to stay within Discord's limits. Run `/sync` again to keep going, or the next hourly run (at :05) will finish it."
    )
  }
  return lines.join("\n")
}

export {
  COMMANDS,
  type CommandsEnv,
  refreshCommands,
  registerCommands,
  SYNC_COMMAND_ID_KEY,
  syncSummary,
}
