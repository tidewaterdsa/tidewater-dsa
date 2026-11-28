/// <reference types="astro/client" />
/// <reference types="@sanity/astro/module" />

/**
 * Cloudflare's per-colo cache, used for edge caching in `middleware.ts`.
 * Declared here because the DOM lib's CacheStorage has no `default`.
 */
interface CacheStorage {
  readonly default: {
    match: (request: Request) => Promise<Response | undefined>
    put: (request: Request, response: Response) => Promise<void>
  }
}

/** Cloudflare Workers KV binding type. */
type KVNamespace = import("@cloudflare/workers-types").KVNamespace

type D1Database = import("@cloudflare/workers-types").D1Database
type D1PreparedStatement =
  import("@cloudflare/workers-types").D1PreparedStatement

/** Cloudflare runtime environment shape. Add bindings here as they're introduced. */
interface CloudflareEnv {
  CACHE: KVNamespace
  /** Append-only Studio change log. See "Change log" in the README. */
  CHANGE_LOG_DB?: D1Database
  /** Signing secret on the change log webhook in Sanity Manage. */
  CHANGE_LOG_WEBHOOK_SECRET?: string
  /** Viewer robot token: resolves user names, reads revisions and history. */
  CHANGE_LOG_SANITY_TOKEN?: string
  /** Private channel for gap alerts, role changes, and daily checkpoints. */
  CHANGE_LOG_DISCORD_WEBHOOK_URL?: string
  /** "production" | "staging". Anything else is treated as non-production. */
  ENVIRONMENT?: string
  GOOGLE_CALENDAR_ID?: string
  GOOGLE_CALENDAR_API_KEY?: string
  GOOGLE_SHEETS_API_KEY?: string
  MAPBOX_GEOCODER_TOKEN?: string
  USE_MOCK_DATA?: string
  PUBLIC_SANITY_VISUAL_EDITING_ENABLED?: string
  SANITY_API_READ_TOKEN?: string
  /** Shared secret the Sanity revalidation webhook must present. */
  SANITY_REVALIDATE_SECRET?: string
  CF_ZONE_ID?: string
  /** Scoped to Cache Purge only. */
  CF_PURGE_TOKEN?: string
}

/** The Astro.locals.runtime shape provided by @astrojs/cloudflare. */
type Runtime = import("@astrojs/cloudflare").Runtime<CloudflareEnv>

declare namespace App {
  type Locals = Runtime
}
