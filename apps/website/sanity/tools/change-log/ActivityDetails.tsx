import { Stack, Text } from "@sanity/ui"
import type {
  CheckpointDetail,
  GapDetail,
  GapReason,
  Member,
  MembersDetail,
} from "@/lib/change-log/types"
import type { Activity } from "./group"
import { formatDateTime } from "./format"

const GAP_COPY: Record<GapReason, string> = {
  "rev-mismatch": "This document changed without the change log receiving it.",
  untracked: "This document was created without the change log receiving it.",
  missing: "This document was deleted without the change log receiving it.",
}

const memberName = (member: Pick<Member, "id" | "name" | "isRobot">) =>
  member.name ?? (member.isRobot ? `API token ${member.id}` : member.id)

const GapDetails = ({ activity }: { activity: Activity }) => {
  const detail = activity.entries[0].detail as GapDetail | null
  if (!detail) return null

  const finder =
    detail.detectedBy === "ingest" ? "the next save to it" : "the hourly check"

  return (
    <Stack space={3}>
      <Text size={1}>
        {GAP_COPY[detail.reason]} It was caught by {finder}. The webhook may
        have been down, disabled, or failing.
      </Text>
      {detail.transactions.length > 0 ? (
        <Stack space={2}>
          <Text size={1} weight="medium">
            Sanity's history shows these saves in between:
          </Text>
          {detail.transactions.map((tx) => (
            <Text key={tx.id} size={1} muted>
              {tx.timestamp ? formatDateTime(tx.timestamp) : "Unknown time"} —{" "}
              {tx.authorName ?? tx.authorId ?? "unknown author"}
            </Text>
          ))}
        </Stack>
      ) : (
        <Text size={1} muted>
          Sanity's history no longer has who made it.
        </Text>
      )}
    </Stack>
  )
}

const MembersDetails = ({ activity }: { activity: Activity }) => {
  const detail = activity.entries[0].detail as MembersDetail | null
  if (!detail) return null

  const changed =
    detail.added.length + detail.removed.length + detail.roleChanged.length

  if (changed === 0 || detail.added.length === detail.members.length) {
    return (
      <Text size={1}>
        Recorded the {detail.members.length} current members of the Sanity
        project:{" "}
        {detail.members.map((m) => `${memberName(m)} (${m.role})`).join(", ")}.
      </Text>
    )
  }

  return (
    <Stack space={2}>
      {detail.added.map((m) => (
        <Text key={`added-${m.id}`} size={1}>
          <strong>{memberName(m)}</strong> was added as {m.role}.
        </Text>
      ))}
      {detail.removed.map((m) => (
        <Text key={`removed-${m.id}`} size={1}>
          <strong>{memberName(m)}</strong> ({m.role}) was removed.
        </Text>
      ))}
      {detail.roleChanged.map((m) => (
        <Text key={`role-${m.id}`} size={1}>
          <strong>{m.name ?? m.id}</strong> changed from {m.from} to {m.to}.
        </Text>
      ))}
      <Text size={1} muted>
        Sanity doesn't report who made membership changes, only that they
        happened before this check.
      </Text>
    </Stack>
  )
}

const CheckpointDetails = ({ activity }: { activity: Activity }) => {
  const entry = activity.entries[0]
  const detail = entry.detail as CheckpointDetail | null
  if (!detail) return null

  return (
    <Stack space={2}>
      <Text size={1}>
        {detail.verified
          ? `Re-checked entries #${detail.fromId}–#${detail.toId} (${detail.entries}) and every hash matched.`
          : `Entry #${detail.brokenAtId} doesn't match its hash. It, or one before it, was changed or removed outside the Worker.`}
      </Text>
      <Text size={1} muted>
        This checkpoint's hash was posted to Discord. If the two ever disagree,
        the log was rewritten.
      </Text>
    </Stack>
  )
}

const BaselineDetails = ({ activity }: { activity: Activity }) => (
  <Text size={1}>
    Recorded the state of {activity.entries.length} existing document
    {activity.entries.length === 1 ? "" : "s"} when the change log started, so
    later changes have something to compare against.
  </Text>
)

export { BaselineDetails, CheckpointDetails, GapDetails, MembersDetails }
