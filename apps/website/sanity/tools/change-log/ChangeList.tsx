import { useState } from "react"
import {
  Badge,
  Button,
  Card,
  Flex,
  Grid,
  Stack,
  Text,
  type CardTone,
} from "@sanity/ui"
import { useSchema } from "sanity"
import type { FieldChange, JsonValue } from "@/lib/change-log/types"
import { formatPath, formatValue } from "./format"

const VISIBLE_BY_DEFAULT = 6

const OP_LABEL: Record<FieldChange["op"], string> = {
  add: "Added",
  remove: "Removed",
  set: "Changed",
  reorder: "Reordered",
}

interface ValueBoxProps {
  label: string
  value: JsonValue | undefined
  tone: CardTone
}

const ValueBox = ({ label, value, tone }: ValueBoxProps) => (
  <Card
    tone={tone}
    padding={2}
    radius={2}
    style={{ maxHeight: 180, overflow: "auto" }}
  >
    <Stack space={2}>
      <Text size={0} muted weight="medium">
        {label}
      </Text>
      <Text
        size={1}
        style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
      >
        {formatValue(value)}
      </Text>
    </Stack>
  </Card>
)

interface ChangeRowProps {
  change: FieldChange
  documentType: string | null
}

const ChangeRow = ({ change, documentType }: ChangeRowProps) => {
  const schema = useSchema()
  const { field, rest } = formatPath(schema, documentType, change.path)
  const sides = [change.from !== undefined, change.to !== undefined].filter(
    Boolean
  ).length

  return (
    <Stack space={2}>
      <Flex align="center" gap={2} wrap="wrap">
        <Text size={1} weight="semibold">
          {field}
        </Text>
        {rest && (
          <Text size={0} muted>
            {rest}
          </Text>
        )}
        <Badge fontSize={0}>{OP_LABEL[change.op]}</Badge>
      </Flex>

      {change.op === "reorder" ? (
        <Text size={1} muted>
          Items in this list were moved.
        </Text>
      ) : (
        <Grid columns={[1, sides]} gap={2}>
          {change.from !== undefined && (
            <ValueBox label="Before" value={change.from} tone="critical" />
          )}
          {change.to !== undefined && (
            <ValueBox label="After" value={change.to} tone="positive" />
          )}
        </Grid>
      )}
    </Stack>
  )
}

interface ChangeListProps {
  changes: FieldChange[]
  documentType: string | null
}

const ChangeList = ({ changes, documentType }: ChangeListProps) => {
  const [expanded, setExpanded] = useState(false)

  if (changes.length === 0) return null

  const visible = expanded ? changes : changes.slice(0, VISIBLE_BY_DEFAULT)
  const hidden = changes.length - visible.length

  return (
    <Stack space={4}>
      {visible.map((change) => (
        <ChangeRow
          key={change.path}
          change={change}
          documentType={documentType}
        />
      ))}
      {hidden > 0 && (
        <Flex>
          <Button
            mode="bleed"
            fontSize={1}
            padding={2}
            text={`Show ${hidden} more change${hidden === 1 ? "" : "s"}`}
            onClick={() => setExpanded(true)}
          />
        </Flex>
      )}
    </Stack>
  )
}

export { ChangeList }
