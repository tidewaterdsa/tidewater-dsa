import { useMemo, useState, type CSSProperties, type ReactNode } from "react"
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
import { useSchema, type SchemaType } from "sanity"
import type { FieldChange, JsonValue } from "@/lib/change-log/types"
import {
  describePath,
  fieldLines,
  isItem,
  itemLabel,
  memberFor,
  type ItemFor,
} from "./describe"
import { formatValue, type RefTitle } from "./format"
import { diffWords, isShortened, shorten, type TextPart } from "./textDiff"
import { useChangeContext } from "./useChangeContext"

const VISIBLE_BY_DEFAULT = 6

const OP_LABEL: Record<FieldChange["op"], string> = {
  add: "Added",
  remove: "Removed",
  set: "Changed",
  reorder: "Reordered",
}

const TEXT_STYLE = { whiteSpace: "pre-wrap", overflowWrap: "anywhere" } as const

// Translucent, so the marks hold up on the tinted boxes in light and dark mode.
const MARK_STYLE: Record<"del" | "ins", CSSProperties> = {
  del: { background: "rgba(220, 38, 38, 0.28)", borderRadius: 2 },
  ins: {
    background: "rgba(22, 163, 74, 0.32)",
    borderRadius: 2,
    textDecoration: "none",
  },
}

interface ValueViewProps {
  value: JsonValue | undefined
  type: SchemaType | undefined
  refTitle: RefTitle
}

/** A list item reads as its Studio label plus whatever was filled in. */
const ValueView = ({ value, type, refTitle }: ValueViewProps) => {
  if (isItem(value)) {
    const lines = fieldLines(type, value, refTitle)
    return (
      <Stack space={2}>
        <Text size={1} weight="medium">
          {itemLabel(type, value, refTitle)}
        </Text>
        {lines.length > 0 ? (
          lines.map((line) => (
            <Text key={line} size={1} style={TEXT_STYLE}>
              {line}
            </Text>
          ))
        ) : (
          <Text size={1} muted>
            Nothing filled in
          </Text>
        )}
      </Stack>
    )
  }

  if (Array.isArray(value) && value.length > 0 && value.every(isItem)) {
    return (
      <Stack space={2}>
        {value.map((item, i) => (
          <Text key={i} size={1}>
            • {itemLabel(memberFor(type, item), item, refTitle)}
          </Text>
        ))}
      </Stack>
    )
  }

  return (
    <Text size={1} style={TEXT_STYLE}>
      {formatValue(value, refTitle)}
    </Text>
  )
}

interface ValueBoxProps {
  label?: string
  tone: CardTone
  children: ReactNode
}

const ValueBox = ({ label, tone, children }: ValueBoxProps) => (
  <Card
    tone={tone}
    padding={2}
    radius={2}
    style={{ maxHeight: 180, overflow: "auto" }}
  >
    <Stack space={2}>
      {label && (
        <Text size={0} muted weight="medium">
          {label}
        </Text>
      )}
      {children}
    </Stack>
  </Card>
)

interface MarkedTextProps {
  parts: TextPart[]
  mark: "del" | "ins"
}

const MarkedText = ({ parts, mark: Mark }: MarkedTextProps) => (
  <Text size={1} style={TEXT_STYLE}>
    {parts.map((part, i) =>
      part.changed ? (
        <Mark key={i} style={MARK_STYLE[Mark]}>
          {part.text}
        </Mark>
      ) : (
        <span key={i}>{part.text}</span>
      )
    )}
  </Text>
)

/** Before and after with the changed words marked, so a one-word edit in a paragraph stands out. */
const TextChange = ({ from, to }: { from: string; to: string }) => {
  const [whole, setWhole] = useState(false)
  const { before, after } = useMemo(() => diffWords(from, to), [from, to])
  const folds = isShortened(before) || isShortened(after)
  const show = (parts: TextPart[]) => (whole ? parts : shorten(parts))

  return (
    <Stack space={2}>
      <Grid columns={[1, 2]} gap={2}>
        <ValueBox label="Before" tone="critical">
          <MarkedText parts={show(before)} mark="del" />
        </ValueBox>
        <ValueBox label="After" tone="positive">
          <MarkedText parts={show(after)} mark="ins" />
        </ValueBox>
      </Grid>
      {folds && (
        <Flex>
          <Button
            mode="bleed"
            fontSize={1}
            padding={2}
            text={whole ? "Show only what changed" : "Show the whole text"}
            onClick={() => setWhole(!whole)}
          />
        </Flex>
      )}
    </Stack>
  )
}

// Single words read fine side by side; marking them would just repeat the boxes.
const isWordyEdit = (
  change: FieldChange
): change is FieldChange & { from: string; to: string } =>
  change.op === "set" &&
  typeof change.from === "string" &&
  typeof change.to === "string" &&
  change.from !== "" &&
  change.to !== "" &&
  /\s/.test(change.from + change.to)

interface ChangeRowProps {
  change: FieldChange
  documentType: string | null
  itemFor: ItemFor
  refTitle: RefTitle
}

const ChangeRow = ({
  change,
  documentType,
  itemFor,
  refTitle,
}: ChangeRowProps) => {
  const schema = useSchema()
  const { field, rest, type } = describePath(
    schema,
    documentType,
    change.path,
    itemFor,
    refTitle
  )
  // Added or removed alone needs no "Before"/"After"; the badge and colour say it.
  const bothSides = change.from !== undefined && change.to !== undefined

  return (
    <Stack space={2}>
      <Flex align="center" gap={2} wrap="wrap">
        <Text size={1} weight="semibold">
          {field}
        </Text>
        {rest && (
          <Text size={1} muted>
            › {rest}
          </Text>
        )}
        <Badge fontSize={0}>{OP_LABEL[change.op]}</Badge>
      </Flex>

      {change.op === "reorder" ? (
        <Text size={1} muted>
          Items in this list were moved.
        </Text>
      ) : isWordyEdit(change) ? (
        <TextChange from={change.from} to={change.to} />
      ) : (
        <Grid columns={[1, bothSides ? 2 : 1]} gap={2}>
          {change.from !== undefined && (
            <ValueBox label={bothSides ? "Before" : undefined} tone="critical">
              <ValueView value={change.from} type={type} refTitle={refTitle} />
            </ValueBox>
          )}
          {change.to !== undefined && (
            <ValueBox label={bothSides ? "After" : undefined} tone="positive">
              <ValueView value={change.to} type={type} refTitle={refTitle} />
            </ValueBox>
          )}
        </Grid>
      )}
    </Stack>
  )
}

interface ChangeListProps {
  changes: FieldChange[]
  documentType: string | null
  documentId: string | null
}

const ChangeList = ({ changes, documentType, documentId }: ChangeListProps) => {
  const [expanded, setExpanded] = useState(false)
  const { itemFor, refTitle } = useChangeContext(documentId, changes)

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
          itemFor={itemFor}
          refTitle={refTitle}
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
