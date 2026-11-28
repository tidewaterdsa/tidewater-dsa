import {
  useCallback,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react"
import { useClient } from "sanity"
import { useRouter } from "sanity/router"
import { toast } from "sonner"
import { EVENT_CUSTOMIZATION_TEMPLATE_ID, EVENT_SCHEMA_TYPE } from "./constants"
import type {
  CustomizationRow,
  CustomizationTarget,
  Occurrence,
  SeriesItem,
} from "./types"
import { plural } from "./utils"
import { formatEventDate } from "@/lib/format"
import { SANITY_API_VERSION } from "@/lib/sanity-config"

type SetCustomizations = Dispatch<SetStateAction<CustomizationRow[] | null>>

/** Dates whose own featured setting won't follow a series switched to `next`. */
const countHoldouts = (series: SeriesItem, next: boolean): number =>
  series.occurrences.filter((o) => {
    const own = o.customization?.featured
    return !o.isPast && typeof own === "boolean" && own !== next
  }).length

/** Opening the editor and the one-click featured toggles. */
export const useCustomizationActions = (
  setCustomizations: SetCustomizations
) => {
  // Keyed by googleEventId, so a series and its dates can be in flight at once.
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set())

  const client = useClient({ apiVersion: SANITY_API_VERSION })
  const router = useRouter()

  const isPending = useCallback(
    (googleEventId: string) => pending.has(googleEventId),
    [pending]
  )

  const openEditor = useCallback(
    ({
      googleEventId,
      titleHint,
      scope,
      customization,
    }: CustomizationTarget) => {
      router.navigate({
        panes: [
          [
            {
              id: `__edit__${customization ? customization.publishedId : crypto.randomUUID()}`,
              params: customization
                ? { type: EVENT_SCHEMA_TYPE }
                : {
                    type: EVENT_SCHEMA_TYPE,
                    template: EVENT_CUSTOMIZATION_TEMPLATE_ID,
                  },
              payload: customization
                ? undefined
                : { googleEventId, titleHint, scope },
            },
          ],
        ],
      })
    },
    [router]
  )

  const openSeriesEditor = useCallback(
    (series: SeriesItem) =>
      openEditor({
        googleEventId: series.id,
        titleHint: series.title,
        scope: "series",
        customization: series.customization,
      }),
    [openEditor]
  )

  /** A one-off event, or a single date of a series. */
  const openEventEditor = useCallback(
    (event: Occurrence) =>
      openEditor({
        googleEventId: event.id,
        titleHint: event.title,
        customization: event.customization,
      }),
    [openEditor]
  )

  /**
   * Optimistically set `featured` (undefined unsets it), then persist.
   *
   * A customization created here skips drafts and goes live immediately - there's no
   * editorial judgment to review on one boolean. An existing one is patched wherever it
   * lives: writing to published while a draft is open gets clobbered on the next publish.
   */
  const writeFeatured = useCallback(
    async (target: CustomizationTarget, value: boolean | undefined) => {
      const key = target.googleEventId
      // Per-row undo - a whole-list snapshot would wipe a concurrent toggle.
      let rollback = () => {}

      setPending((prev) => new Set(prev).add(key))

      try {
        if (target.customization) {
          const { currentId, featured: previous } = target.customization

          const setFeatured = (featured: boolean | null | undefined) =>
            setCustomizations((prev) =>
              prev
                ? prev.map((c) =>
                    c._id === currentId ? { ...c, featured } : c
                  )
                : prev
            )

          setFeatured(value)
          rollback = () => setFeatured(previous)

          const patch = client.patch(currentId)
          await (
            value === undefined
              ? patch.unset(["featured"])
              : patch.set({ featured: value })
          ).commit()
        } else if (value !== undefined) {
          // Mint the id up front so the optimistic row matches what the server stores.
          const newId = crypto.randomUUID()

          setCustomizations((prev) => [
            ...(prev ?? []),
            {
              _id: newId,
              googleEventId: target.googleEventId,
              scope: target.scope ?? null,
              featured: value,
            },
          ])
          rollback = () =>
            setCustomizations((prev) =>
              prev ? prev.filter((c) => c._id !== newId) : prev
            )

          await client.create({
            _id: newId,
            _type: EVENT_SCHEMA_TYPE,
            googleEventId: target.googleEventId,
            titleHint: target.titleHint,
            ...(target.scope && { scope: target.scope }),
            featured: value,
          })
        }
      } catch (err) {
        rollback()
        throw err
      } finally {
        setPending((prev) => {
          const next = new Set(prev)
          next.delete(key)
          return next
        })
      }
    },
    [client, setCustomizations]
  )

  const toggleEventFeatured = useCallback(
    async (event: Occurrence) => {
      const next = !event.featured
      const label = `“${event.title}”`

      try {
        await writeFeatured(
          {
            googleEventId: event.id,
            titleHint: event.title,
            customization: event.customization,
          },
          next || undefined
        )
        toast.success(
          next
            ? `${label} has been set as featured`
            : `${label} has been set as not featured`
        )
      } catch (err) {
        toast.error(
          next
            ? `Error setting ${label} as featured`
            : `Error unsetting ${label} as featured`,
          { description: err instanceof Error ? err.message : "Unknown error" }
        )
      }
    },
    [writeFeatured]
  )

  const toggleSeriesFeatured = useCallback(
    async (series: SeriesItem) => {
      const next = series.customization?.featured !== true
      const label = `“${series.title}”`
      const holdouts = countHoldouts(series, next)

      try {
        await writeFeatured(
          {
            googleEventId: series.id,
            titleHint: series.title,
            scope: "series",
            customization: series.customization,
          },
          next || undefined
        )
        toast.success(
          next
            ? `Every date of ${label} is now featured`
            : `${label} is no longer featured`,
          {
            description:
              holdouts === 0
                ? undefined
                : next
                  ? `${plural(holdouts, "skipped date")} will stay unfeatured.`
                  : `${plural(holdouts, "date")} featured on ${holdouts === 1 ? "its" : "their"} own will stay featured.`,
          }
        )
      } catch (err) {
        toast.error(
          next ? `Error featuring ${label}` : `Error unfeaturing ${label}`,
          { description: err instanceof Error ? err.message : "Unknown error" }
        )
      }
    },
    [writeFeatured]
  )

  const toggleDateFeatured = useCallback(
    async (series: SeriesItem, date: Occurrence) => {
      const seriesFeatured = series.customization?.featured === true
      const next = !date.featured
      const label = date.startISO
        ? `“${date.title}” on ${formatEventDate(date.startISO)}`
        : `“${date.title}”`

      try {
        // Only store an override where the date differs from its series.
        await writeFeatured(
          {
            googleEventId: date.id,
            titleHint: date.title,
            customization: date.customization,
          },
          next === seriesFeatured ? undefined : next
        )
        toast.success(
          next
            ? `${label} has been set as featured`
            : `${label} has been set as not featured`
        )
      } catch (err) {
        toast.error(
          next
            ? `Error setting ${label} as featured`
            : `Error unsetting ${label} as featured`,
          { description: err instanceof Error ? err.message : "Unknown error" }
        )
      }
    },
    [writeFeatured]
  )

  return {
    isPending,
    openSeriesEditor,
    openEventEditor,
    toggleEventFeatured,
    toggleSeriesFeatured,
    toggleDateFeatured,
  }
}
