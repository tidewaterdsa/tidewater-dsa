import type {
  ExecutionContext,
  ScheduledController,
} from "@cloudflare/workers-types"
import type { SSRManifest } from "astro"
import { App } from "astro/app"
import { handle } from "@astrojs/cloudflare/handler"
import { runScheduledChecks } from "@/lib/change-log/scheduled"

/** The adapter's own entrypoint plus a cron handler. Wired up in astro.config.mjs. */

type HandlerRequest = Parameters<typeof handle>[2]
type HandlerEnv = Parameters<typeof handle>[3]

export const createExports = (manifest: SSRManifest) => {
  const app = new App(manifest)

  const fetch = (
    request: HandlerRequest,
    env: HandlerEnv,
    ctx: ExecutionContext
  ) => handle(manifest, app, request, env, ctx)

  const scheduled = (
    controller: ScheduledController,
    env: CloudflareEnv,
    ctx: ExecutionContext
  ) => {
    ctx.waitUntil(runScheduledChecks(env, controller.scheduledTime))
  }

  return { default: { fetch, scheduled } }
}
