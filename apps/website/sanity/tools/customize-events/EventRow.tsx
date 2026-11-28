import { Box, Button, Card, Flex, Stack, Text } from "@sanity/ui"
import { EditIcon, LaunchIcon, StarIcon } from "@sanity/icons"
import { CustomizationBadges } from "./CustomizationBadges"
import type { EventItem, GoogleCalendarEventRow, Taxonomies } from "./types"
import { DSA_RED } from "../../theme"
import { formatEventMeta } from "@/lib/format"

/** Format the date/time + location line shown under each event's title. */
const formatMetaLine = (event: GoogleCalendarEventRow): string => {
  const parts: string[] = []

  if (event.startISO) {
    parts.push(formatEventMeta(event.startISO, event.isAllDay))
  }
  if (event.location) parts.push(event.location)

  return parts.join(" • ")
}

interface EventRowProps {
  item: EventItem
  taxonomies: Taxonomies
  pending: boolean
  onOpen: () => void
  onToggleFeatured: () => void
}

export const EventRow = ({
  item,
  taxonomies,
  pending,
  onOpen,
  onToggleFeatured,
}: EventRowProps) => {
  const { occurrence: event } = item
  const { featured, isCustomized } = event

  return (
    <Card
      padding={0}
      radius={2}
      border
      tone={isCustomized ? "default" : "transparent"}
      style={{
        borderLeft: isCustomized
          ? `3px solid ${DSA_RED}`
          : "3px solid rgba(0, 0, 0, 0.08)",
      }}
    >
      <Box padding={4}>
        <Flex align="center" justify="space-between" gap={3} wrap="wrap">
          {/* The basis makes the buttons wrap under, not squeeze, in the narrow pane. */}
          <Stack space={3} style={{ flex: "1 1 260px", minWidth: 0 }}>
            <Text size={2} weight="medium">
              {event.title}
            </Text>
            <Text size={1} muted>
              {formatMetaLine(event)}
            </Text>
            <CustomizationBadges
              customization={event.customization}
              taxonomies={taxonomies}
            />
          </Stack>

          <Flex gap={2} align="center" style={{ flexShrink: 0 }}>
            <Button
              icon={StarIcon}
              text={featured ? "Featured" : "Feature"}
              mode={featured ? "default" : "ghost"}
              tone="caution"
              title={
                featured
                  ? "Remove from Featured Events"
                  : "Show in Featured Events"
              }
              onClick={onToggleFeatured}
              disabled={pending}
            />
            {event.htmlLink && (
              <Button
                icon={LaunchIcon}
                mode="ghost"
                title="Open in Google Calendar"
                aria-label="Open in Google Calendar"
                // Sanity UI's Button has no `as` prop, so this can't be an anchor.
                onClick={() =>
                  window.open(event.htmlLink, "_blank", "noopener,noreferrer")
                }
              />
            )}
            {isCustomized ? (
              <Button
                icon={EditIcon}
                mode="ghost"
                text="Edit"
                onClick={onOpen}
              />
            ) : (
              <Button
                text="Customize"
                mode="default"
                tone="primary"
                onClick={onOpen}
              />
            )}
          </Flex>
        </Flex>
      </Box>
    </Card>
  )
}
