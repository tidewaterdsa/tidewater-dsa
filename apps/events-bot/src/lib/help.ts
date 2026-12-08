import {
  ApplicationCommandPermissionType,
  InteractionResponseType,
  MessageFlags,
  PermissionFlagsBits,
  type APIApplicationCommandPermission,
  type APIInteractionResponse,
} from "discord-api-types/v10"
import type { CommandAccess } from "@/types"
import { getState } from "./bot-state"
import { createBudget } from "./budget"
import { SYNC_COMMAND_ID_KEY } from "./commands"
import type { Db } from "./db"
import { editOriginalResponse, getCommandAccess } from "./discord"
import { helpPayload } from "./help-payloads"

interface HelpEnv {
  DISCORD_GUILD_ID?: string
  EVENTS_CHANNEL_ID?: string
  ORGANIZER_LOG_CHANNEL_ID?: string
  DISCORD_BOT_TOKEN?: string
}

/** Who asked, as the interaction describes them. */
interface HelpMember {
  userId: string
  roles: string[]
  /** Their permissions bitfield in the channel they asked from. */
  permissions: string
}

interface HelpContext {
  env: HelpEnv
  db: Db
  member: HelpMember
  applicationId: string
  interactionToken: string
  waitUntil: (promise: Promise<void>) => void
}

const isAdmin = (member: HelpMember): boolean =>
  (BigInt(member.permissions) & PermissionFlagsBits.Administrator) !== 0n

/** The member's own setting, then their roles' (any allow wins), then @everyone's. */
const decide = (
  settings: APIApplicationCommandPermission[],
  member: HelpMember,
  guildId: string
): boolean | null => {
  const isRole = (setting: APIApplicationCommandPermission) =>
    setting.type === ApplicationCommandPermissionType.Role
  const forMember = settings.find(
    (setting) =>
      setting.type === ApplicationCommandPermissionType.User &&
      setting.id === member.userId
  )
  if (forMember) return forMember.permission

  const forRoles = settings.filter(
    (setting) => isRole(setting) && member.roles.includes(setting.id)
  )
  if (forRoles.length > 0) return forRoles.some((setting) => setting.permission)

  // @everyone's role ID is the server's ID.
  const forEveryone = settings.find(
    (setting) => isRole(setting) && setting.id === guildId
  )
  return forEveryone?.permission ?? null
}

/**
 * Only decides whether help explains /sync; Discord enforces who can run it.
 * The command's own settings come before the app-wide ones, and channel
 * limits are left out since they say where, not who.
 */
const canUseSync = (
  access: CommandAccess[],
  ids: { syncCommandId: string; applicationId: string; guildId: string },
  member: HelpMember
): boolean => {
  if (isAdmin(member)) return true
  const settingsFor = (id: string) =>
    access.find((entry) => entry.id === id)?.permissions ?? []
  return (
    decide(settingsFor(ids.syncCommandId), member, ids.guildId) ??
    decide(settingsFor(ids.applicationId), member, ids.guildId) ??
    // /sync's default: admins only.
    false
  )
}

const isOrganizer = async ({
  env,
  db,
  member,
  applicationId,
}: HelpContext): Promise<boolean> => {
  if (isAdmin(member)) return true
  const { DISCORD_BOT_TOKEN: token, DISCORD_GUILD_ID: guildId } = env
  const syncCommandId = await getState(db, SYNC_COMMAND_ID_KEY)
  if (!token || !guildId || !syncCommandId) return false

  try {
    const access = await getCommandAccess(
      { token, budget: createBudget(1) },
      applicationId,
      guildId
    )
    return canUseSync(access, { syncCommandId, applicationId, guildId }, member)
  } catch (err) {
    const reason = err instanceof Error ? err.message : "Unknown error"
    console.error(
      "[events-bot] /events-help couldn't check /sync access:",
      reason
    )
    return false
  }
}

const sendHelp = async (ctx: HelpContext): Promise<void> => {
  const { env, member, applicationId, interactionToken } = ctx
  const organizer = await isOrganizer(ctx)
  const body = helpPayload({
    eventsChannelId: env.EVENTS_CHANNEL_ID || null,
    organizer: organizer
      ? {
          admin: isAdmin(member),
          logChannelId: env.ORGANIZER_LOG_CHANNEL_ID || null,
        }
      : null,
  })

  try {
    await editOriginalResponse(
      { token: env.DISCORD_BOT_TOKEN ?? "", budget: createBudget(2) },
      applicationId,
      interactionToken,
      body
    )
  } catch (err) {
    const reason = err instanceof Error ? err.message : "Unknown error"
    console.error("[events-bot] /events-help reply failed:", reason)
  }
}

/** Answers privately at once; checking /sync access is a Discord call. */
const startHelp = (ctx: HelpContext): APIInteractionResponse => {
  ctx.waitUntil(sendHelp(ctx))
  return {
    type: InteractionResponseType.DeferredChannelMessageWithSource,
    data: { flags: MessageFlags.Ephemeral },
  }
}

export { startHelp, type HelpMember }
