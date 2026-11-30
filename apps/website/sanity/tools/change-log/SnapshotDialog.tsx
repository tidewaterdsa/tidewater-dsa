import { useEffect, useState } from "react"
import {
  Box,
  Button,
  Card,
  Flex,
  Dialog,
  Spinner,
  Stack,
  Text,
} from "@sanity/ui"
import { CopyIcon } from "@sanity/icons"
import { diffDocuments } from "@/lib/change-log/diff"
import type { EntryFull } from "@/lib/change-log/types"
import { ChangeList } from "./ChangeList"
import { formatDateTime } from "./format"
import { useChangeLogApi } from "./useChangeLogApi"

interface SnapshotDialogProps {
  entryId: number
  onClose: () => void
}

/** Removed content, field by field, plus the raw JSON for a developer to restore from. */
const SnapshotDialog = ({ entryId, onClose }: SnapshotDialogProps) => {
  const request = useChangeLogApi()
  const [entry, setEntry] = useState<EntryFull | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let cancelled = false

    request<EntryFull>(`/entries/${entryId}`)
      .then((result) => !cancelled && setEntry(result))
      .catch((err: Error) => !cancelled && setError(err.message))

    return () => {
      cancelled = true
    }
  }, [entryId, request])

  const copyJson = async () => {
    if (!entry?.snapshot) return
    await navigator.clipboard.writeText(JSON.stringify(entry.snapshot, null, 2))
    setCopied(true)
  }

  return (
    <Dialog
      id={`change-log-snapshot-${entryId}`}
      header="What was removed"
      onClose={onClose}
      width={2}
    >
      <Box padding={4}>
        {error ? (
          <Card tone="critical" padding={3} radius={2}>
            <Text size={1}>{error}</Text>
          </Card>
        ) : !entry ? (
          <Flex justify="center" padding={4}>
            <Spinner muted />
          </Flex>
        ) : (
          <Stack space={4}>
            <Text size={1} muted>
              {entry.documentTitle ?? entry.documentId} as it was just before{" "}
              {formatDateTime(entry.occurredAt ?? entry.recordedAt)}
            </Text>
            <ChangeList
              changes={diffDocuments(entry.snapshot, null)}
              documentType={entry.documentType}
              documentId={entry.baseId}
            />
            <Flex>
              <Button
                mode="ghost"
                fontSize={1}
                padding={2}
                icon={CopyIcon}
                text={copied ? "Copied" : "Copy as JSON (for restoring)"}
                onClick={copyJson}
              />
            </Flex>
          </Stack>
        )}
      </Box>
    </Dialog>
  )
}

export { SnapshotDialog }
