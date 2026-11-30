import { useState, type ReactNode } from "react"
import {
  Badge,
  Box,
  Button,
  Card,
  Flex,
  Stack,
  Text,
  type BadgeTone,
  type CardTone,
} from "@sanity/ui"
import { DocumentIcon } from "@sanity/icons"
import { UserAvatar, useSchema } from "sanity"
import { IntentLink } from "sanity/router"
import type { Action, Activity } from "./group"
import { ActorName, SPECIAL_ACTORS } from "./ActorName"
import {
  BaselineDetails,
  CheckpointDetails,
  GapDetails,
  MembersDetails,
} from "./ActivityDetails"
import { ChangeList } from "./ChangeList"
import { documentTypeTitle, formatRange } from "./format"
import { SnapshotDialog } from "./SnapshotDialog"

interface ActionCopy {
  verb: string
  badge: string
  tone: BadgeTone
}

const ACTION_COPY: Record<Action, ActionCopy> = {
  edited: { verb: "edited the draft of", badge: "Draft", tone: "default" },
  published: { verb: "published", badge: "Published", tone: "positive" },
  unpublished: { verb: "unpublished", badge: "Unpublished", tone: "caution" },
  discarded: {
    verb: "discarded the draft of",
    badge: "Draft discarded",
    tone: "caution",
  },
  created: { verb: "created", badge: "Created live", tone: "primary" },
  "changed-live": {
    verb: "changed the live version of",
    badge: "Live change",
    tone: "primary",
  },
  deleted: { verb: "deleted", badge: "Deleted", tone: "critical" },
  uploaded: { verb: "uploaded", badge: "Upload", tone: "default" },
  gap: { verb: "", badge: "Missed change", tone: "critical" },
  baseline: { verb: "", badge: "Starting point", tone: "default" },
  members: { verb: "", badge: "Members", tone: "caution" },
  checkpoint: { verb: "", badge: "Checkpoint", tone: "positive" },
}

// Removed content is the one thing the card can't otherwise show. Everything
// else is already in the before/after of the changes.
const REMOVALS = new Set<Action>(["deleted", "unpublished", "discarded"])

// Sanity-owned types have no Studio editor to open.
const isEditable = (type: string | null) =>
  Boolean(type && !type.startsWith("sanity."))

const cardTone = (activity: Activity): CardTone => {
  if (activity.action === "gap") return "critical"
  if (activity.action === "members") return "caution"
  if (
    activity.action === "checkpoint" &&
    activity.entries[0].detail?.verified === false
  ) {
    return "critical"
  }
  return "default"
}

const DocumentName = ({ activity }: { activity: Activity }) => {
  const schema = useSchema()
  const label =
    activity.documentTitle ??
    documentTypeTitle(schema, activity.documentType) ??
    activity.baseId ??
    "a document"

  if (!activity.baseId || !isEditable(activity.documentType)) {
    return <strong>{label}</strong>
  }

  return (
    <IntentLink
      intent="edit"
      params={{ id: activity.baseId, type: activity.documentType ?? undefined }}
      style={{ color: "inherit", fontWeight: 600 }}
    >
      {label}
    </IntentLink>
  )
}

const Headline = ({ activity }: { activity: Activity }) => {
  const actor = <ActorName id={activity.actorId} name={activity.actorName} />

  switch (activity.action) {
    case "gap":
      return (
        <>
          A change to <DocumentName activity={activity} /> wasn't captured live
          {activity.actorId && <> (by {actor})</>}
        </>
      )
    case "baseline":
      return <>Change log started</>
    case "members":
      return <>Sanity project members changed</>
    case "checkpoint":
      return activity.entries[0].detail?.verified === false ? (
        <>Checkpoint: verification failed</>
      ) : (
        <>Checkpoint: chain verified</>
      )
    default:
      return (
        <>
          <strong>{actor}</strong> {ACTION_COPY[activity.action].verb}{" "}
          <DocumentName activity={activity} />
        </>
      )
  }
}

const Details = ({ activity }: { activity: Activity }): ReactNode => {
  switch (activity.action) {
    case "gap":
      return (
        <Stack space={4}>
          <GapDetails activity={activity} />
          <ChangeList
            changes={activity.changes}
            documentType={activity.documentType}
            documentId={activity.baseId}
          />
        </Stack>
      )
    case "members":
      return <MembersDetails activity={activity} />
    case "checkpoint":
      return <CheckpointDetails activity={activity} />
    case "baseline":
      return <BaselineDetails activity={activity} />
    case "deleted":
    case "unpublished":
    case "discarded":
      return (
        <Text size={1} muted>
          The log keeps a copy of what was removed.
        </Text>
      )
    default:
      return activity.changes.length > 0 ? (
        <ChangeList
          changes={activity.changes}
          documentType={activity.documentType}
          documentId={activity.baseId}
        />
      ) : (
        <Text size={1} muted>
          No field changes (Sanity bookkeeping only).
        </Text>
      )
  }
}

const ActivityCard = ({ activity }: { activity: Activity }) => {
  const [snapshotId, setSnapshotId] = useState<number | null>(null)
  const copy = ACTION_COPY[activity.action]
  const showAvatar = activity.actorId && !SPECIAL_ACTORS.has(activity.actorId)
  const snapshotEntry = REMOVALS.has(activity.action)
    ? [...activity.entries].reverse().find((e) => e.hasSnapshot)
    : undefined
  const ids = activity.entries.map((e) => e.id)
  const idRange =
    ids.length === 1
      ? `#${ids[0]}`
      : `#${Math.min(...ids)}–#${Math.max(...ids)}`

  return (
    <Card padding={4} radius={2} border tone={cardTone(activity)}>
      <Stack space={4}>
        <Flex align="flex-start" gap={3}>
          <Box flex="none">
            {showAvatar ? (
              <UserAvatar user={activity.actorId as string} size={1} />
            ) : (
              <Text size={2} muted>
                <DocumentIcon />
              </Text>
            )}
          </Box>
          <Stack space={2} flex={1} style={{ minWidth: 0 }}>
            <Flex align="center" gap={2} wrap="wrap">
              <Text size={2}>
                <Headline activity={activity} />
              </Text>
              <Badge tone={copy.tone} fontSize={0}>
                {copy.badge}
              </Badge>
            </Flex>
            <Text size={1} muted>
              {formatRange(activity.start, activity.end)}
              {` · entry ${idRange}`}
            </Text>
          </Stack>
        </Flex>

        <Box paddingLeft={[0, 5]}>
          <Details activity={activity} />
        </Box>

        {snapshotEntry && (
          <Flex paddingLeft={[0, 5]}>
            <Button
              mode="ghost"
              fontSize={1}
              padding={2}
              text="Show what was removed"
              onClick={() => setSnapshotId(snapshotEntry.id)}
            />
          </Flex>
        )}
      </Stack>

      {snapshotId !== null && (
        <SnapshotDialog
          entryId={snapshotId}
          onClose={() => setSnapshotId(null)}
        />
      )}
    </Card>
  )
}

export { ActivityCard }
