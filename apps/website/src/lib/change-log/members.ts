import { appendEntries } from "./chain"
import { alertLines, notifyDiscord } from "./discord"
import { parseJson } from "./queries"
import { fetchProjectMembers, resolveUserNames } from "./sanity-api"
import type { ScheduledEnv } from "./scheduled"
import type { Member, MembersDetail } from "./types"

const memberLabel = (member: {
  id: string
  name: string | null
  isRobot?: boolean
}) => member.name ?? (member.isRobot ? `API token ${member.id}` : member.id)

/** Sanity can't tell us who changed a role, only that it changed, so this records the before and after. */
const snapshotMembers = async (
  env: ScheduledEnv,
  db: D1Database,
  token: string
): Promise<void> => {
  const members = await fetchProjectMembers(token)
  // Robot ids make the batched users lookup fail, so only people get names.
  const names = await resolveUserNames(
    members.filter((m) => !m.isRobot).map((m) => m.id),
    token,
    env.CACHE
  )

  const current: Member[] = members
    .map((m) => ({
      id: m.id,
      name: names.get(m.id) ?? null,
      role: m.role,
      isRobot: m.isRobot,
    }))
    .sort((a, b) => a.id.localeCompare(b.id))

  const lastRow = await db
    .prepare(
      "SELECT detail FROM change_log WHERE kind = 'members' ORDER BY id DESC LIMIT 1"
    )
    .first<{ detail: string }>()
  const previous = lastRow
    ? (parseJson<MembersDetail>(lastRow.detail)?.members ?? [])
    : null

  const before = new Map((previous ?? []).map((m) => [m.id, m]))
  const after = new Map(current.map((m) => [m.id, m]))

  const added = current.filter((m) => !before.has(m.id))
  const removed = (previous ?? []).filter((m) => !after.has(m.id))
  const roleChanged = current.flatMap((m) => {
    const was = before.get(m.id)
    return was && was.role !== m.role
      ? [{ id: m.id, name: m.name, from: was.role, to: m.role }]
      : []
  })

  const changed = added.length + removed.length + roleChanged.length > 0
  if (previous && !changed) return

  const detail: MembersDetail = {
    members: current,
    added,
    removed,
    roleChanged,
  }
  await appendEntries(db, [{ kind: "members", detail }])

  // The first snapshot is just a starting point, not news.
  if (!previous) return

  const lines = [
    ...added.map((m) => `• **${memberLabel(m)}** was added as ${m.role}`),
    ...removed.map((m) => `• **${memberLabel(m)}** (${m.role}) was removed`),
    ...roleChanged.map(
      (m) => `• **${memberLabel(m)}** changed from ${m.from} to ${m.to}`
    ),
  ]
  await notifyDiscord(
    env,
    `👥 Sanity project members changed\n${alertLines(lines)}`
  )
}

export { snapshotMembers }
