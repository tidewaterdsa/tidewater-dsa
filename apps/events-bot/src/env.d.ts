type D1Database = import("@cloudflare/workers-types").D1Database

/** Cloudflare runtime environment shape. Add bindings here as they're introduced. */
interface CloudflareEnv {
  /** Which Discord event and post belong to which Action Network event. */
  EVENTS_DB: D1Database
  /** "production" | "staging". */
  ENVIRONMENT?: string
  DISCORD_APPLICATION_ID?: string
  DISCORD_PUBLIC_KEY?: string
  DISCORD_GUILD_ID?: string
  /** Where announcements go. */
  EVENTS_CHANNEL_ID?: string
  /** Private organizer channel for RSVP cancellation notices. Optional. */
  ORGANIZER_LOG_CHANNEL_ID?: string
  ORGANIZER_ROLE_ID?: string
  DISCORD_BOT_TOKEN?: string
  /** The chapter's group key from Action Network → API & Sync. */
  ACTION_NETWORK_API_KEY?: string
}
