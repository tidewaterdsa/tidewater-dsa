import {
  Button,
  Card,
  Flex,
  Grid,
  Select,
  Stack,
  Text,
  TextInput,
} from "@sanity/ui"
import { useSchema } from "sanity"
import type { EntryScope, SummaryResponse } from "@/lib/change-log/types"
import { ActorName } from "./ActorName"
import { documentTypeTitle } from "./format"

interface FilterState {
  actor: string
  document: string
  scope: EntryScope
  /** yyyy-mm-dd, inclusive on both ends. */
  from: string
  to: string
}

const EMPTY_FILTERS: FilterState = {
  actor: "",
  document: "",
  scope: "all",
  from: "",
  to: "",
}

const SCOPE_LABELS: Record<EntryScope, string> = {
  all: "Every edit, including drafts",
  live: "Live changes only",
  alerts: "Problems only",
}

interface FiltersProps {
  value: FilterState
  onChange: (next: FilterState) => void
  summary: SummaryResponse | null
}

const Field = ({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) => (
  <Stack space={2}>
    <Text size={1} weight="medium">
      {label}
    </Text>
    {children}
  </Stack>
)

const Filters = ({ value, onChange, summary }: FiltersProps) => {
  const schema = useSchema()
  const set = (patch: Partial<FilterState>) => onChange({ ...value, ...patch })
  const active = JSON.stringify(value) !== JSON.stringify(EMPTY_FILTERS)

  return (
    <Card padding={3} radius={2} border>
      <Stack space={3}>
        <Grid columns={[1, 2, 5]} gap={3}>
          <Field label="Person">
            <Select
              value={value.actor}
              onChange={(e) => set({ actor: e.currentTarget.value })}
            >
              <option value="">Everyone</option>
              {summary?.people.map((person) => (
                <option key={person.id} value={person.id}>
                  <ActorName id={person.id} name={person.name} />
                </option>
              ))}
            </Select>
          </Field>

          <Field label="Document">
            <Select
              value={value.document}
              onChange={(e) => set({ document: e.currentTarget.value })}
            >
              <option value="">All documents</option>
              {summary?.documents.map((doc) => (
                <option key={doc.baseId} value={doc.baseId}>
                  {doc.title ??
                    documentTypeTitle(schema, doc.type) ??
                    doc.baseId}
                </option>
              ))}
            </Select>
          </Field>

          <Field label="Show">
            <Select
              value={value.scope}
              onChange={(e) =>
                set({ scope: e.currentTarget.value as EntryScope })
              }
            >
              {(Object.keys(SCOPE_LABELS) as EntryScope[]).map((scope) => (
                <option key={scope} value={scope}>
                  {SCOPE_LABELS[scope]}
                </option>
              ))}
            </Select>
          </Field>

          <Field label="From">
            <TextInput
              type="date"
              value={value.from}
              onChange={(e) => set({ from: e.currentTarget.value })}
            />
          </Field>

          <Field label="To">
            <TextInput
              type="date"
              value={value.to}
              onChange={(e) => set({ to: e.currentTarget.value })}
            />
          </Field>
        </Grid>

        {active && (
          <Flex justify="flex-end">
            <Button
              mode="bleed"
              fontSize={1}
              padding={2}
              text="Clear filters"
              onClick={() => onChange(EMPTY_FILTERS)}
            />
          </Flex>
        )}
      </Stack>
    </Card>
  )
}

export { EMPTY_FILTERS, Filters, type FilterState }
