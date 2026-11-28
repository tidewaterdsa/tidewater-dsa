import type { ReactNode } from "react"
import { Badge, Flex } from "@sanity/ui"
import { EVENT_COLORS, type EventTypeColor } from "@/lib/event-type-config"
import type { Customization, Taxonomies } from "./types"

const ATTENDANCE_LABELS: Record<string, string> = {
  in_person: "In-person",
  virtual: "Virtual",
  hybrid: "Hybrid",
}

const MAX_TOPICS = 3

const colorHex = (color: string | null): string | null =>
  color && color in EVENT_COLORS
    ? EVENT_COLORS[color as EventTypeColor].hex
    : null

// Badge wraps children in a Text span, so the dot has to be inline too.
const Dot = ({ hex }: { hex: string }) => (
  <span
    style={{
      display: "inline-block",
      width: 8,
      height: 8,
      marginRight: 5,
      borderRadius: "50%",
      backgroundColor: hex,
    }}
  />
)

interface CustomizationBadgesProps {
  customization: Customization | null
  taxonomies: Taxonomies
  /** Shown ahead of the badges, e.g. "Skipped" on a date that opts out of its series. */
  leading?: ReactNode
}

/** One badge per field the customization sets, so rows show what's been done at a glance. */
export const CustomizationBadges = ({
  customization: c,
  taxonomies,
  leading,
}: CustomizationBadgesProps) => {
  const badges: ReactNode[] = []

  if (c?.eventType) {
    const type = taxonomies.eventTypes.get(c.eventType)
    const hex = colorHex(type?.color ?? null)
    badges.push(
      <Badge key="type" tone="primary">
        {hex && <Dot hex={hex} />}
        {type?.label ?? c.eventType}
      </Badge>
    )
  }
  if (c?.attendance) {
    badges.push(
      <Badge key="attendance">
        {ATTENDANCE_LABELS[c.attendance] ?? c.attendance}
      </Badge>
    )
  }
  if (c?.workingGroup) {
    badges.push(
      <Badge key="group">
        {taxonomies.workingGroups.get(c.workingGroup) ?? c.workingGroup}
      </Badge>
    )
  }

  const topics = c?.topics ?? []
  for (const topic of topics.slice(0, MAX_TOPICS)) {
    badges.push(<Badge key={`topic-${topic}`}>#{topic}</Badge>)
  }
  if (topics.length > MAX_TOPICS) {
    badges.push(
      <Badge key="topics-more">+{topics.length - MAX_TOPICS} topics</Badge>
    )
  }

  if (c?.rsvpLink) badges.push(<Badge key="rsvp">RSVP link</Badge>)
  if (c?.summary) badges.push(<Badge key="summary">Summary</Badge>)

  if (!leading && badges.length === 0) return null

  return (
    <Flex gap={1} wrap="wrap" align="center">
      {leading}
      {badges}
    </Flex>
  )
}
