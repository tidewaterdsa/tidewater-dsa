import {
  appendEntries,
  findBrokenRow,
  GENESIS_HASH,
  type StoredRow,
} from "./chain"
import { notifyDiscord } from "./discord"
import { parseJson } from "./queries"
import type { ScheduledEnv } from "./scheduled"
import type { CheckpointDetail } from "./types"

// Just under a day and a week, so an hourly cron that runs a little late
// doesn't push the checkpoint back an hour each time.
const CHECKPOINT_INTERVAL_MS = 23.5 * 60 * 60 * 1000
const QUIET_CHECKPOINT_INTERVAL_MS = (7 * 24 - 0.5) * 60 * 60 * 1000

const VERIFY_PAGE_SIZE = 500

interface CheckpointRow {
  id: number
  recorded_at: string
  detail: string
}

/**
 * Re-verifies everything since the last checkpoint, then anchors the head in
 * Discord: the day after anything is logged, otherwise once a week.
 */
const writeCheckpoint = async (
  env: ScheduledEnv,
  db: D1Database,
  now: number
): Promise<void> => {
  const last = await db
    .prepare(
      "SELECT id, recorded_at, detail FROM change_log WHERE kind = 'checkpoint' ORDER BY id DESC LIMIT 1"
    )
    .first<CheckpointRow>()

  const age = last ? now - Date.parse(last.recorded_at) : Infinity
  if (age < CHECKPOINT_INTERVAL_MS) return

  const newRows = await db
    .prepare("SELECT COUNT(*) AS n FROM change_log WHERE id > ?")
    .bind(last?.id ?? 0)
    .first<{ n: number }>()
  const newEntries = newRows?.n ?? 0

  // The last posted hash still covers everything, so a quiet week only needs
  // a sign that the check is still running.
  if (newEntries === 0 && age < QUIET_CHECKPOINT_INTERVAL_MS) return

  const lastDetail = last ? parseJson<CheckpointDetail>(last.detail) : null
  let afterId = lastDetail?.toId ?? 0
  let expectedPrevHash = lastDetail?.toHash ?? GENESIS_HASH
  let entries = 0
  let brokenAtId: number | null = null

  for (;;) {
    const { results } = await db
      .prepare("SELECT * FROM change_log WHERE id > ? ORDER BY id LIMIT ?")
      .bind(afterId, VERIFY_PAGE_SIZE)
      .all<StoredRow>()

    if (results.length === 0) break

    brokenAtId = await findBrokenRow(results, expectedPrevHash)
    if (brokenAtId !== null) break

    const tail = results[results.length - 1]
    afterId = tail.id
    expectedPrevHash = tail.hash
    entries += results.length

    if (results.length < VERIFY_PAGE_SIZE) break
  }

  const detail: CheckpointDetail = {
    fromId: (lastDetail?.toId ?? 0) + 1,
    toId: afterId,
    toHash: expectedPrevHash,
    entries,
    verified: brokenAtId === null,
    brokenAtId,
  }

  const [id] = await appendEntries(db, [{ kind: "checkpoint", detail }])
  const row = await db
    .prepare("SELECT hash FROM change_log WHERE id = ?")
    .bind(id)
    .first<{ hash: string }>()

  const noun = newEntries === 1 ? "entry" : "entries"
  const logged = !last
    ? `${newEntries} ${noun} so far`
    : newEntries === 0
      ? "nothing new logged this week"
      : `${newEntries} new ${noun}`
  const message =
    brokenAtId === null
      ? `📒 Change log checkpoint #${id}: ${logged}, chain verified.`
      : `🚨 **Change log verification failed at entry #${brokenAtId}.** Entries may have been altered or removed outside the Worker.`

  await notifyDiscord(
    env,
    `${message}\nCheckpoint hash: \`${row?.hash ?? "unknown"}\``
  )
}

export { writeCheckpoint }
