import { useState } from "react"
import { Badge, Box, Button, Card, Flex, Stack, Text } from "@sanity/ui"
import {
  ChevronDownIcon,
  ChevronRightIcon,
  EditIcon,
  StarIcon,
  SyncIcon,
} from "@sanity/icons"
import { CustomizationBadges } from "./CustomizationBadges"
import { OccurrenceRow } from "./OccurrenceRow"
import type { Occurrence, SeriesItem, Taxonomies } from "./types"
import { eventTime, plural } from "./utils"
import { DSA_RED } from "../../theme"
import { formatEventMeta } from "@/lib/format"

/** Dates listed before "Show all" - a weekly series has 50+ in the window. */
const DATES_PREVIEW = 6

/** The date the summary line describes: the next one, else the latest. */
const headlineDate = (dates: Occurrence[]): Occurrence =>
  dates.reduce((best, d) => {
    if (best.isPast !== d.isPast) return best.isPast ? d : best
    const later = eventTime(d) > eventTime(best)
    return d.isPast === later ? d : best
  })

const formatMetaLine = (dates: Occurrence[], headline: Occurrence): string => {
  const upcoming = dates.filter((d) => !d.isPast).length
  const count =
    upcoming === dates.length
      ? plural(dates.length, "upcoming date")
      : upcoming === 0
        ? plural(dates.length, "past date")
        : plural(dates.length, "date")

  const parts = [count]
  if (headline.startISO) {
    const when = formatEventMeta(headline.startISO, headline.isAllDay)
    parts.push(headline.isPast ? `last ${when}` : `next ${when}`)
  }
  if (headline.location) parts.push(headline.location)

  return parts.join(" • ")
}

interface SeriesRowProps {
  series: SeriesItem
  /** The series' dates that pass the time filter, in display order. */
  dates: Occurrence[]
  isCustomized: boolean
  taxonomies: Taxonomies
  isPending: (googleEventId: string) => boolean
  onOpenSeries: () => void
  onToggleSeriesFeatured: () => void
  onOpenDate: (date: Occurrence) => void
  onToggleDateFeatured: (date: Occurrence) => void
}

export const SeriesRow = ({
  series,
  dates,
  isCustomized,
  taxonomies,
  isPending,
  onOpenSeries,
  onToggleSeriesFeatured,
  onOpenDate,
  onToggleDateFeatured,
}: SeriesRowProps) => {
  const [expanded, setExpanded] = useState(false)
  const [showAll, setShowAll] = useState(false)

  const featured = series.customization?.featured === true
  const headline = headlineDate(dates)
  const overrides = dates.filter((d) => d.isCustomized).length
  const listed = showAll ? dates : dates.slice(0, DATES_PREVIEW)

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
        overflow: "hidden",
      }}
    >
      <Box padding={4}>
        <Flex align="center" justify="space-between" gap={3} wrap="wrap">
          {/* The basis makes the buttons wrap under, not squeeze, in the narrow pane. */}
          <Stack space={3} style={{ flex: "1 1 260px", minWidth: 0 }}>
            <Flex align="center" gap={2} wrap="wrap">
              <Text size={2} weight="medium">
                {series.title}
              </Text>
              <Badge tone="suggest" title="Repeating event in Google Calendar">
                <SyncIcon style={{ marginRight: 3 }} />
                {series.cadence}
              </Badge>
            </Flex>
            <Text size={1} muted>
              {formatMetaLine(dates, headline)}
            </Text>
            <CustomizationBadges
              customization={series.customization}
              taxonomies={taxonomies}
            />
          </Stack>

          <Flex gap={2} align="center" style={{ flexShrink: 0 }}>
            <Button
              icon={StarIcon}
              text={featured ? "Featured" : "Feature all"}
              mode={featured ? "default" : "ghost"}
              tone="caution"
              title={
                featured
                  ? "Stop featuring this series"
                  : "Feature every date in this series, including ones added later"
              }
              onClick={onToggleSeriesFeatured}
              disabled={isPending(series.id)}
            />
            {series.hasSeriesSettings ? (
              <Button
                icon={EditIcon}
                mode="ghost"
                text="Edit series"
                onClick={onOpenSeries}
              />
            ) : (
              <Button
                text="Customize series"
                mode="default"
                tone="primary"
                title="Set the type, RSVP link, summary and more for every date at once"
                onClick={onOpenSeries}
              />
            )}
          </Flex>
        </Flex>
      </Box>

      <Card borderTop tone="inherit">
        <Button
          mode="bleed"
          width="fill"
          justify="flex-start"
          padding={3}
          radius={0}
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
        >
          <Flex align="center" gap={2} paddingX={1}>
            <Text size={1} muted>
              {expanded ? <ChevronDownIcon /> : <ChevronRightIcon />}
            </Text>
            <Text size={1} weight="medium">
              {expanded ? "Hide dates" : `Show ${plural(dates.length, "date")}`}
            </Text>
            {overrides > 0 && (
              <Text size={1} muted>
                · {plural(overrides, "date")} with{" "}
                {overrides === 1 ? "its" : "their"} own settings
              </Text>
            )}
          </Flex>
        </Button>
      </Card>

      {expanded && (
        <Card borderTop tone="inherit" paddingY={2}>
          <Stack space={1}>
            {listed.map((date) => (
              <OccurrenceRow
                key={date.id}
                occurrence={date}
                seriesTitle={series.title}
                seriesLocation={headline.location}
                seriesFeatured={featured}
                taxonomies={taxonomies}
                pending={isPending(date.id)}
                onOpen={() => onOpenDate(date)}
                onToggleFeatured={() => onToggleDateFeatured(date)}
              />
            ))}
            {dates.length > DATES_PREVIEW && (
              <Box paddingX={3} paddingTop={1}>
                <Button
                  mode="bleed"
                  fontSize={1}
                  text={
                    showAll ? "Show fewer" : `Show all ${dates.length} dates`
                  }
                  onClick={() => setShowAll((v) => !v)}
                />
              </Box>
            )}
          </Stack>
        </Card>
      )}
    </Card>
  )
}
