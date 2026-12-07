import type {
  ExecutionContext,
  ScheduledController,
} from "@cloudflare/workers-types"
import { runScheduledSync } from "@/lib/scheduled"

/** Worker entrypoint: the hourly sync. `fetch` 404s until slash commands exist. */

const fetch = async (): Promise<Response> =>
  new Response("Not found", { status: 404 })

const scheduled = (
  controller: ScheduledController,
  env: CloudflareEnv,
  ctx: ExecutionContext
) => {
  ctx.waitUntil(runScheduledSync(env, controller.scheduledTime))
}

export default { fetch, scheduled }
