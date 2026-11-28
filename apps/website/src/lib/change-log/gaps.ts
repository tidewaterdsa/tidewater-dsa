import { fetchHistoryTransactions, resolveUserNames } from "./sanity-api"
import type { GapDetail, GapReason, GapTransaction } from "./types"

interface GapEnv {
  CHANGE_LOG_SANITY_TOKEN?: string
  CACHE?: KVNamespace
}

interface GapInput {
  documentId: string
  reason: GapReason
  expectedRev: string | null
  foundRev: string | null
  detectedBy: GapDetail["detectedBy"]
  /** Where to start asking Sanity's history for the missed transactions. */
  since: { transaction: string } | { time: string }
}

/** Best-effort: who made the changes we missed, while Sanity still has the history. */
const missedTransactions = async (
  env: GapEnv,
  documentId: string,
  since: GapInput["since"]
): Promise<GapTransaction[]> => {
  const token = env.CHANGE_LOG_SANITY_TOKEN
  if (!token) return []

  try {
    const transactions = (
      await fetchHistoryTransactions(token, documentId, since)
    ).filter((tx) => !("transaction" in since) || tx.id !== since.transaction)

    const authorIds = transactions.flatMap((tx) =>
      tx.author ? [tx.author] : []
    )
    const names = await resolveUserNames(authorIds, token, env.CACHE)

    return transactions.map((tx) => ({
      id: tx.id,
      timestamp: tx.timestamp ?? null,
      authorId: tx.author ?? null,
      authorName: tx.author ? (names.get(tx.author) ?? null) : null,
    }))
  } catch (err) {
    const reason = err instanceof Error ? err.message : "Unknown error"
    console.error("[change-log] history lookup failed:", reason)
    return []
  }
}

const describeGap = async (
  env: GapEnv,
  input: GapInput
): Promise<GapDetail> => ({
  reason: input.reason,
  expectedRev: input.expectedRev,
  foundRev: input.foundRev,
  detectedBy: input.detectedBy,
  transactions: await missedTransactions(env, input.documentId, input.since),
})

/** One line per gap for the Discord alert. */
const gapSummary = (title: string, detail: GapDetail): string => {
  const authors = [
    ...new Set(
      detail.transactions.map((tx) => tx.authorName ?? tx.authorId ?? "unknown")
    ),
  ]
  const who = authors.length > 0 ? `by ${authors.join(", ")}` : "author unknown"

  const what =
    detail.reason === "missing"
      ? "was deleted"
      : detail.reason === "untracked"
        ? "was created"
        : "was changed"

  return `• **${title}** ${what} without being logged (${who})`
}

export { describeGap, gapSummary, type GapEnv }
