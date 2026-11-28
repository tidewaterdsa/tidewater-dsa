const DISCORD_MAX_CONTENT = 2000
const MAX_ALERT_LINES = 10

interface NotifyEnv {
  CHANGE_LOG_DISCORD_WEBHOOK_URL?: string
  ENVIRONMENT?: string
}

const alertLines = (lines: string[]): string =>
  lines.length > MAX_ALERT_LINES
    ? [
        ...lines.slice(0, MAX_ALERT_LINES),
        `…and ${lines.length - MAX_ALERT_LINES} more`,
      ].join("\n")
    : lines.join("\n")

/** Never throws: a failed alert must not fail the write it's reporting on. */
const notifyDiscord = async (
  env: NotifyEnv,
  message: string
): Promise<void> => {
  const url = env.CHANGE_LOG_DISCORD_WEBHOOK_URL
  if (!url) return

  const prefix =
    env.ENVIRONMENT === "production" ? "" : `**[${env.ENVIRONMENT ?? "dev"}]** `
  let content = prefix + message
  if (content.length > DISCORD_MAX_CONTENT) {
    content = `${content.slice(0, DISCORD_MAX_CONTENT - 1)}…`
  }

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // Names come from Sanity profiles; don't let one ping @everyone.
      body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
    })

    if (!res.ok) {
      console.error(
        "[change-log] discord post failed:",
        res.status,
        await res.text()
      )
    }
  } catch (err) {
    const reason = err instanceof Error ? err.message : "Unknown error"
    console.error("[change-log] discord post failed:", reason)
  }
}

export { alertLines, notifyDiscord }
