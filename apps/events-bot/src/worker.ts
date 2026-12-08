import type {
  ExecutionContext,
  ScheduledController,
} from "@cloudflare/workers-types"
import { handleInteraction } from "@/lib/interactions"
import { runScheduledTasks } from "@/lib/scheduled"

/** Worker entrypoint: Discord interactions and the hourly sync. */

const fetch = async (
  request: Request,
  env: CloudflareEnv,
  ctx: ExecutionContext
): Promise<Response> => {
  const { pathname } = new URL(request.url)
  if (request.method === "POST" && pathname === "/interactions") {
    return handleInteraction(request, env, ctx)
  }
  return new Response("Not found", { status: 404 })
}

const scheduled = (
  controller: ScheduledController,
  env: CloudflareEnv,
  ctx: ExecutionContext
) => {
  ctx.waitUntil(runScheduledTasks(env, controller.scheduledTime))
}

export default { fetch, scheduled }
