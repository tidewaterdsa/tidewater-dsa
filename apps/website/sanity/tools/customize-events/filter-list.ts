import type {
  FacetCounts,
  ListFilters,
  ListItem,
  Occurrence,
  StatusFilter,
  TimeFilter,
  VisibleItem,
} from "./types"
import { eventTime } from "./utils"

const datesOf = (item: ListItem): Occurrence[] =>
  item.kind === "series" ? item.occurrences : [item.occurrence]

const matchesTime = (date: Occurrence, time: TimeFilter): boolean =>
  time === "all" || (time === "past") === date.isPast

// Only dates in view count, or an old override would mark an upcoming row with nothing to show for it.
const isCustomizedIn = (item: ListItem, time: TimeFilter): boolean =>
  item.kind === "series"
    ? item.hasSeriesSettings ||
      item.occurrences.some((o) => matchesTime(o, time) && o.isCustomized)
    : item.occurrence.isCustomized

const matchesStatus = (
  item: ListItem,
  status: StatusFilter,
  time: TimeFilter
): boolean =>
  status === "all" || (status === "customized") === isCustomizedIn(item, time)

const matchesSearch = (item: ListItem, query: string): boolean => {
  if (!query) return true

  const text = [
    item.kind === "series" ? item.title : "",
    ...datesOf(item).flatMap((o) => [o.title, o.location]),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase()

  return text.includes(query)
}

/** Apply search and the status/time filters, and count each dropdown option. */
export const filterList = (
  items: ListItem[],
  { search, status, time }: ListFilters
): { visible: VisibleItem[]; counts: FacetCounts } => {
  const query = search.trim().toLowerCase()
  const searched = items.filter((item) => matchesSearch(item, query))

  const hasDateIn = (item: ListItem, t: TimeFilter) =>
    datesOf(item).some((o) => matchesTime(o, t))

  const inTime = searched.filter((item) => hasDateIn(item, time))
  const customized = inTime.filter((item) => isCustomizedIn(item, time)).length
  const countInStatus = (t: TimeFilter) =>
    searched.filter(
      (item) => hasDateIn(item, t) && matchesStatus(item, status, t)
    ).length

  const counts: FacetCounts = {
    total: items.length,
    byStatus: {
      all: inTime.length,
      customized,
      uncustomized: inTime.length - customized,
    },
    // A series can have dates on both sides of today, so these needn't add up.
    byTime: {
      all: countInStatus("all"),
      upcoming: countInStatus("upcoming"),
      past: countInStatus("past"),
    },
  }

  // Past reads most-recent-first - the window opens three months back.
  const newestFirst = time === "past"

  const visible = inTime
    .filter((item) => matchesStatus(item, status, time))
    .map((item) => {
      const dates = datesOf(item).filter((o) => matchesTime(o, time))
      return {
        item,
        dates: newestFirst ? dates.reverse() : dates,
        isCustomized: isCustomizedIn(item, time),
      }
    })
    .sort((a, b) =>
      newestFirst
        ? eventTime(b.dates[0]) - eventTime(a.dates[0])
        : eventTime(a.dates[0]) - eventTime(b.dates[0])
    )

  return { visible, counts }
}
