import { Badge, Box, Button, Flex, Stack, Text } from "@sanity/ui"
import { EditIcon, LaunchIcon, StarFilledIcon, StarIcon } from "@sanity/icons"
import { CustomizationBadges } from "./CustomizationBadges"
import type { Occurrence, Taxonomies } from "./types"
import { formatEventMeta } from "@/lib/format"

const featureButtonTitle = (
  occurrence: Occurrence,
  seriesFeatured: boolean
): string => {
  const own = occurrence.customization?.featured
  if (seriesFeatured) {
    return own === false
      ? "Skipped. Click to feature it with the rest of the series."
      : "Featured with the series. Click to skip this date."
  }
  return own === true
    ? "Featured on its own. Click to unfeature."
    : "Feature just this date"
}

interface OccurrenceRowProps {
  occurrence: Occurrence
  seriesTitle: string
  /** Hidden on dates at the series' usual place. */
  seriesLocation: string | null
  seriesFeatured: boolean
  taxonomies: Taxonomies
  pending: boolean
  onOpen: () => void
  onToggleFeatured: () => void
}

export const OccurrenceRow = ({
  occurrence,
  seriesTitle,
  seriesLocation,
  seriesFeatured,
  taxonomies,
  pending,
  onOpen,
  onToggleFeatured,
}: OccurrenceRowProps) => {
  const skipped = seriesFeatured && occurrence.customization?.featured === false
  const featureTitle = featureButtonTitle(occurrence, seriesFeatured)
  const editTitle = occurrence.isCustomized
    ? "Edit this date's own settings"
    : "Customize this date only"

  return (
    <Box paddingX={4} paddingY={2}>
      <Flex align="center" gap={3} wrap="wrap">
        <Stack space={2} flex={1} style={{ minWidth: 220 }}>
          <Text size={1} weight="medium" muted={occurrence.isPast}>
            {occurrence.startISO
              ? formatEventMeta(occurrence.startISO, occurrence.isAllDay)
              : "No date"}
            {/* Google lets a single date be renamed. */}
            {occurrence.title !== seriesTitle && ` · ${occurrence.title}`}
          </Text>
          {occurrence.location && occurrence.location !== seriesLocation && (
            <Text size={1} muted textOverflow="ellipsis">
              {occurrence.location}
            </Text>
          )}
          <CustomizationBadges
            customization={occurrence.customization}
            taxonomies={taxonomies}
            leading={skipped && <Badge tone="caution">Skipped</Badge>}
          />
        </Stack>

        <Flex gap={1} align="center" style={{ flexShrink: 0 }}>
          <Button
            icon={occurrence.featured ? StarFilledIcon : StarIcon}
            mode={occurrence.featured && !seriesFeatured ? "default" : "bleed"}
            tone="caution"
            title={featureTitle}
            aria-label={featureTitle}
            aria-pressed={occurrence.featured}
            onClick={onToggleFeatured}
            disabled={pending}
          />
          <Button
            icon={EditIcon}
            mode="bleed"
            text={occurrence.isCustomized ? "Edit" : undefined}
            title={editTitle}
            aria-label={editTitle}
            onClick={onOpen}
          />
          {occurrence.htmlLink && (
            <Button
              icon={LaunchIcon}
              mode="bleed"
              title="Open in Google Calendar"
              aria-label="Open in Google Calendar"
              onClick={() =>
                window.open(
                  occurrence.htmlLink,
                  "_blank",
                  "noopener,noreferrer"
                )
              }
            />
          )}
        </Flex>
      </Flex>
    </Box>
  )
}
