import { useCallback, useMemo, useState } from "react"
import {
  Box,
  Button,
  Card,
  Flex,
  Heading,
  Spinner,
  Stack,
  Text,
} from "@sanity/ui"
import { RefreshIcon } from "@sanity/icons"
import { EventRow } from "./EventRow"
import { SeriesRow } from "./SeriesRow"
import { Toolbar } from "./Toolbar"
import { buildList } from "./build-list"
import { filterList } from "./filter-list"
import type { StatusFilter, TimeFilter } from "./types"
import { useCustomizationActions } from "./useCustomizationActions"
import { useCustomizeData } from "./useCustomizeData"

const DEFAULT_STATUS: StatusFilter = "all"
const DEFAULT_TIME: TimeFilter = "upcoming"

export const CustomizeEventsTool = () => {
  const {
    events,
    customizations,
    setCustomizations,
    taxonomies,
    loadedAt,
    error,
    loading,
    load,
  } = useCustomizeData()
  const {
    isPending,
    openSeriesEditor,
    openEventEditor,
    toggleEventFeatured,
    toggleSeriesFeatured,
    toggleDateFeatured,
  } = useCustomizationActions(setCustomizations)

  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(DEFAULT_STATUS)
  const [timeFilter, setTimeFilter] = useState<TimeFilter>(DEFAULT_TIME)

  const items = useMemo(
    () =>
      events && customizations
        ? buildList(events, customizations, loadedAt)
        : [],
    [events, customizations, loadedAt]
  )

  const { visible, counts } = useMemo(
    () =>
      filterList(items, {
        search,
        status: statusFilter,
        time: timeFilter,
      }),
    [items, search, statusFilter, timeFilter]
  )

  const hasActiveFilters =
    search.trim().length > 0 ||
    statusFilter !== DEFAULT_STATUS ||
    timeFilter !== DEFAULT_TIME

  const resetFilters = useCallback(() => {
    setSearch("")
    setStatusFilter(DEFAULT_STATUS)
    setTimeFilter(DEFAULT_TIME)
  }, [])

  return (
    <Box padding={4} style={{ maxWidth: 1100, margin: "0 auto" }}>
      <Stack space={4}>
        <Flex align="center" justify="space-between" wrap="wrap" gap={3}>
          <Stack space={3} flex={1} style={{ minWidth: 280 }}>
            <Heading size={2}>Customize Events</Heading>
            <Text size={1} muted>
              Feature Google Calendar events, categorize them, or add RSVP links
              and summaries. Repeating events share one row: changes to the
              series apply to every date, and any single date can still be
              changed on its own.
            </Text>
          </Stack>
          <Button
            icon={RefreshIcon}
            mode="ghost"
            text="Refresh"
            onClick={load}
            disabled={loading}
            loading={loading}
          />
        </Flex>

        <Toolbar
          search={search}
          onSearch={setSearch}
          statusFilter={statusFilter}
          onStatusChange={setStatusFilter}
          timeFilter={timeFilter}
          onTimeChange={setTimeFilter}
          counts={counts}
          hasActiveFilters={hasActiveFilters}
          onResetFilters={resetFilters}
        />

        {error ? (
          <Card tone="critical" padding={3} radius={2}>
            <Text size={1}>Could not load events: {error}</Text>
          </Card>
        ) : loading && !events ? (
          <Flex justify="center" padding={5}>
            <Spinner muted />
          </Flex>
        ) : visible.length === 0 ? (
          <Card tone="transparent" padding={5} radius={2} border>
            <Stack space={3}>
              <Text align="center" size={1} muted>
                No events match these filters.
              </Text>
              {hasActiveFilters && (
                <Flex justify="center">
                  <Button
                    mode="ghost"
                    text="Clear filters"
                    onClick={resetFilters}
                  />
                </Flex>
              )}
              {counts.total === 0 && (
                <Text align="center" size={1} muted>
                  The Google Calendar returned no events in the default window
                  (3 months back, 12 months forward).
                </Text>
              )}
            </Stack>
          </Card>
        ) : (
          <Stack space={3}>
            {visible.map(({ item, dates, isCustomized }) =>
              item.kind === "series" ? (
                <SeriesRow
                  key={item.id}
                  series={item}
                  dates={dates}
                  isCustomized={isCustomized}
                  taxonomies={taxonomies}
                  isPending={isPending}
                  onOpenSeries={() => openSeriesEditor(item)}
                  onToggleSeriesFeatured={() => toggleSeriesFeatured(item)}
                  onOpenDate={openEventEditor}
                  onToggleDateFeatured={(date) =>
                    toggleDateFeatured(item, date)
                  }
                />
              ) : (
                <EventRow
                  key={item.id}
                  item={item}
                  taxonomies={taxonomies}
                  pending={isPending(item.id)}
                  onOpen={() => openEventEditor(item.occurrence)}
                  onToggleFeatured={() => toggleEventFeatured(item.occurrence)}
                />
              )
            )}
          </Stack>
        )}
      </Stack>
    </Box>
  )
}
