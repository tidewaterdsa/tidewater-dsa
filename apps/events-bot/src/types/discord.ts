import type {
  APIGuildScheduledEvent,
  RESTPostAPIChannelMessageJSONBody,
  RESTPostAPIGuildScheduledEventJSONBody,
} from "discord-api-types/v10"

/** The parts of a message the bot sets, for both posting and editing. */
export type MessageBody = Pick<
  RESTPostAPIChannelMessageJSONBody,
  "content" | "embeds" | "components" | "allowed_mentions"
>

export type ScheduledEventBody = RESTPostAPIGuildScheduledEventJSONBody

/** The fields sync reads from Discord's list of a server's events. */
export type GuildEvent = Pick<
  APIGuildScheduledEvent,
  "id" | "description" | "entity_metadata" | "creator" | "user_count"
>
