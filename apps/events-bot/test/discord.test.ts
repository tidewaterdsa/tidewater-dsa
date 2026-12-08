import { afterEach, describe, expect, it, vi } from "vitest"
import { createBudget } from "@/lib/budget"
import { DiscordApiError, editMessage } from "@/lib/discord"

const body = { content: "Chapter meeting" }

/** Answers each request with the next response in line, noting when it came. */
const respondWith = (...responses: (() => Response)[]): number[] => {
  const times: number[] = []
  vi.stubGlobal("fetch", async () => {
    times.push(performance.now())
    const next = responses.shift()
    if (!next) throw new Error("No responses left")
    return next()
  })
  return times
}

const rateLimited = (retryAfter: number) => () =>
  Response.json(
    { message: "You are being rate limited.", retry_after: retryAfter },
    { status: 429, headers: { "X-RateLimit-Scope": "shared" } }
  )

const ok =
  (headers: Record<string, string> = {}) =>
  () =>
    Response.json({ id: "message-1" }, { headers })

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("Discord rate limits", () => {
  it("waits out a rate limit and tries again", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    const times = respondWith(rateLimited(0.05), ok())

    await editMessage({ token: "t", budget: createBudget(5) }, "c", "m", body)

    expect(times).toHaveLength(2)
    expect(times[1] - times[0]).toBeGreaterThanOrEqual(45)
  })

  it("pauses after using up a bucket, so the next request isn't refused", async () => {
    const times = respondWith(
      ok({ "X-RateLimit-Remaining": "0", "X-RateLimit-Reset-After": "0.05" }),
      ok()
    )
    const ctx = { token: "t", budget: createBudget(5) }

    await editMessage(ctx, "c", "m1", body)
    await editMessage(ctx, "c", "m2", body)

    expect(times[1] - times[0]).toBeGreaterThanOrEqual(45)
  })

  it("gives up rather than wait past the run's time limit", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    respondWith(rateLimited(5))
    const started = performance.now()

    await expect(
      editMessage({ token: "t", budget: createBudget(5, 1000) }, "c", "m", body)
    ).rejects.toBeInstanceOf(DiscordApiError)
    expect(performance.now() - started).toBeLessThan(500)
  })
})
