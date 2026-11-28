import { Card, Flex, Stack, Text } from "@sanity/ui"
import { CheckmarkCircleIcon, ErrorOutlineIcon, LockIcon } from "@sanity/icons"
import type { SummaryResponse } from "@/lib/change-log/types"
import { formatDateTime } from "./format"

const IntegrityBanner = ({ summary }: { summary: SummaryResponse }) => {
  const checkpoint = summary.lastCheckpoint
  const failed = checkpoint?.detail.verified === false

  return (
    <Card
      padding={3}
      radius={2}
      border
      tone={failed ? "critical" : "transparent"}
    >
      <Flex gap={3} align="flex-start">
        <Text size={2}>
          {failed ? (
            <ErrorOutlineIcon />
          ) : checkpoint ? (
            <CheckmarkCircleIcon />
          ) : (
            <LockIcon />
          )}
        </Text>
        <Stack space={2} flex={1} style={{ minWidth: 0 }}>
          <Text size={1}>
            {summary.totalEntries.toLocaleString()} entries. Nobody, including
            administrators, can edit or delete them from the Studio.
          </Text>
          {!checkpoint ? (
            <Text size={1} muted>
              The first checkpoint is written within an hour of setup.
            </Text>
          ) : failed ? (
            <Text size={1} weight="semibold">
              The last checkpoint ({formatDateTime(checkpoint.recordedAt)})
              found entry #{checkpoint.detail.brokenAtId} altered or removed
              outside the Studio.
            </Text>
          ) : (
            <Text size={1} muted style={{ overflowWrap: "anywhere" }}>
              Last verified {formatDateTime(checkpoint.recordedAt)} (checkpoint
              #{checkpoint.id}). Hash {checkpoint.hash}, which should match the
              one posted to Discord.
            </Text>
          )}
        </Stack>
      </Flex>
    </Card>
  )
}

export { IntegrityBanner }
