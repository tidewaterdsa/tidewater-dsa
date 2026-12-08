import type {
  APIApplicationCommand,
  APIGuildApplicationCommandPermissions,
  APIGuildScheduledEvent,
  RESTPostAPIChannelMessageJSONBody,
  RESTPostAPIGuildScheduledEventJSONBody,
  RESTPutAPIApplicationGuildCommandsJSONBody,
} from "discord-api-types/v10"

export type CommandsBody = RESTPutAPIApplicationGuildCommandsJSONBody

/** The fields the bot reads back from registering its commands. */
export type RegisteredCommand = Pick<APIApplicationCommand, "id" | "name">

/** Who an admin let use a command (or every command) under Server Settings → Integrations. */
export type CommandAccess = Pick<
  APIGuildApplicationCommandPermissions,
  "id" | "permissions"
>

/** The parts of a message the bot sets, for both posting and editing. */
export type MessageBody = Pick<
  RESTPostAPIChannelMessageJSONBody,
  "content" | "embeds" | "components" | "allowed_mentions" | "flags"
>

export type ScheduledEventBody = RESTPostAPIGuildScheduledEventJSONBody

/** The fields sync reads from Discord's list of a server's events. */
export type GuildEvent = Pick<
  APIGuildScheduledEvent,
  "id" | "description" | "entity_metadata" | "creator" | "user_count"
>
