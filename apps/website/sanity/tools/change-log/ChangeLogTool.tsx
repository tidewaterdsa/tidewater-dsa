import { useCallback, useEffect, useMemo, useState } from "react"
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
import { fromZonedTime } from "date-fns-tz"
import { REGION_TIMEZONE } from "@/lib/region"
import type {
  EntriesResponse,
  EntrySummary,
  SummaryResponse,
} from "@/lib/change-log/types"
import { ActivityCard } from "./ActivityCard"
import { EMPTY_FILTERS, Filters, type FilterState } from "./Filters"
import { groupActivity } from "./group"
import { IntegrityBanner } from "./IntegrityBanner"
import { useChangeLogApi } from "./useChangeLogApi"

const PAGE_SIZE = 200

// Dates are picked in the chapter's timezone, matching how times are shown.
const startOfDay = (date: string): string =>
  fromZonedTime(`${date}T00:00:00`, REGION_TIMEZONE).toISOString()

const nextDay = (date: string): string => {
  const [y, m, d] = date.split("-").map(Number)
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10)
}

const toParams = (
  filters: FilterState,
  cursor: number | null
): URLSearchParams => {
  const params = new URLSearchParams({
    limit: String(PAGE_SIZE),
    scope: filters.scope,
  })
  if (cursor) params.set("cursor", String(cursor))
  if (filters.actor) params.set("actor", filters.actor)
  if (filters.document) params.set("document", filters.document)
  if (filters.from) params.set("since", startOfDay(filters.from))
  if (filters.to) params.set("until", startOfDay(nextDay(filters.to)))
  return params
}

const ChangeLogTool = () => {
  const request = useChangeLogApi()
  const [filters, setFilters] = useState<FilterState>(EMPTY_FILTERS)
  const [summary, setSummary] = useState<SummaryResponse | null>(null)
  const [entries, setEntries] = useState<EntrySummary[]>([])
  const [nextCursor, setNextCursor] = useState<number | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)

    try {
      const [summaryRes, entriesRes] = await Promise.all([
        request<SummaryResponse>("/summary"),
        request<EntriesResponse>("/entries", toParams(filters, null)),
      ])
      setSummary(summaryRes)
      setEntries(entriesRes.entries)
      setNextCursor(entriesRes.nextCursor)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unknown error")
    } finally {
      setLoading(false)
    }
  }, [filters, request])

  useEffect(() => {
    load()
  }, [load])

  const loadMore = useCallback(async () => {
    if (!nextCursor) return
    setLoadingMore(true)

    try {
      const res = await request<EntriesResponse>(
        "/entries",
        toParams(filters, nextCursor)
      )
      setEntries((prev) => [...prev, ...res.entries])
      setNextCursor(res.nextCursor)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unknown error")
    } finally {
      setLoadingMore(false)
    }
  }, [filters, nextCursor, request])

  const activity = useMemo(() => groupActivity(entries), [entries])

  return (
    <Box padding={4} style={{ maxWidth: 1100, margin: "0 auto" }}>
      <Stack space={4}>
        <Flex align="center" justify="space-between" wrap="wrap" gap={3}>
          <Stack space={2}>
            <Heading size={2}>Change Log</Heading>
            <Text size={1} muted>
              Every change made in the Studio: who made it, when, and what
              changed. Kept outside Sanity so it can't be edited.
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

        {summary && <IntegrityBanner summary={summary} />}

        <Filters value={filters} onChange={setFilters} summary={summary} />

        {error ? (
          <Card tone="critical" padding={3} radius={2}>
            <Text size={1}>Could not load the change log: {error}</Text>
          </Card>
        ) : loading && entries.length === 0 ? (
          <Flex justify="center" padding={5}>
            <Spinner muted />
          </Flex>
        ) : activity.length === 0 ? (
          <Card tone="transparent" padding={5} radius={2} border>
            <Text align="center" size={1} muted>
              Nothing matches these filters.
            </Text>
          </Card>
        ) : (
          <Stack space={3}>
            {activity.map((item) => (
              <ActivityCard key={item.key} activity={item} />
            ))}
            {nextCursor && (
              <Flex justify="center" paddingTop={2}>
                <Button
                  mode="ghost"
                  text="Load older"
                  onClick={loadMore}
                  loading={loadingMore}
                  disabled={loadingMore}
                />
              </Flex>
            )}
          </Stack>
        )}
      </Stack>
    </Box>
  )
}

export { ChangeLogTool }
