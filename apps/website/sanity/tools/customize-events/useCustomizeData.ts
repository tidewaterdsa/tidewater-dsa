import { useCallback, useEffect, useRef, useState } from "react"
import { useClient } from "sanity"
import { useRouterState } from "sanity/router"
import type { RouterState } from "sanity/router"
import type {
  CustomizationRow,
  GoogleCalendarEventRow,
  Taxonomies,
} from "./types"
import { SANITY_API_VERSION } from "@/lib/sanity-config"

const CUSTOMIZATIONS_QUERY = `
  *[_type == "event" && defined(googleEventId) && !(_id in path("versions.**"))]{
    _id,
    googleEventId,
    scope,
    featured,
    eventType,
    attendance,
    topics,
    workingGroup,
    rsvpLink,
    summary
  }
`

const TAXONOMIES_QUERY = `{
  "eventTypes": *[_type == "eventTypes" && _id == "eventTypes"][0].types[]{
    label,
    "value": value.current,
    color
  },
  "workingGroups": *[_type == "workingGroups" && _id == "workingGroups"][0].groups[]{
    label,
    "value": value.current
  }
}`

interface TaxonomyRows {
  eventTypes:
    | { label: string | null; value: string | null; color: string | null }[]
    | null
  workingGroups: { label: string | null; value: string | null }[] | null
}

const EMPTY_TAXONOMIES: Taxonomies = {
  eventTypes: new Map(),
  workingGroups: new Map(),
}

const toTaxonomies = (rows: TaxonomyRows | null): Taxonomies => {
  const taxonomies: Taxonomies = {
    eventTypes: new Map(),
    workingGroups: new Map(),
  }

  for (const t of rows?.eventTypes ?? []) {
    if (t.value && t.label) {
      taxonomies.eventTypes.set(t.value, { label: t.label, color: t.color })
    }
  }
  for (const g of rows?.workingGroups ?? []) {
    if (g.value && g.label) taxonomies.workingGroups.set(g.value, g.label)
  }

  return taxonomies
}

/** True while a customization is open in the pane beside this list. */
const selectEditorIsOpen = (state: RouterState): boolean =>
  Array.isArray(state.panes) && state.panes.length > 0

/** Calendar events, their customizations and taxonomy labels for the tool. */
export const useCustomizeData = () => {
  const [events, setEvents] = useState<GoogleCalendarEventRow[] | null>(null)
  const [customizations, setCustomizations] = useState<
    CustomizationRow[] | null
  >(null)
  const [taxonomies, setTaxonomies] = useState<Taxonomies>(EMPTY_TAXONOMIES)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  // Past vs upcoming is judged as of the last load, which keeps render pure.
  const [loadedAt, setLoadedAt] = useState(0)

  const client = useClient({ apiVersion: SANITY_API_VERSION })

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)

    try {
      const [googleCalendarRes, customizedRes, taxonomyRes] = await Promise.all(
        [
          fetch("/api/google-calendar-events", {
            credentials: "same-origin",
          }).then(async (r) => {
            if (!r.ok) {
              throw new Error(
                `Failed to fetch events: ${r.status} ${r.statusText}`
              )
            }
            return r.json() as Promise<{ events: GoogleCalendarEventRow[] }>
          }),
          client.fetch<CustomizationRow[]>(CUSTOMIZATIONS_QUERY),
          // Only used for badge labels; slugs are an acceptable fallback.
          client.fetch<TaxonomyRows>(TAXONOMIES_QUERY).catch(() => null),
        ]
      )
      setEvents(googleCalendarRes.events)
      setCustomizations(customizedRes ?? [])
      setTaxonomies(toTaxonomies(taxonomyRes))
      setLoadedAt(Date.now())
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unknown error")
    } finally {
      setLoading(false)
    }
  }, [client])

  useEffect(() => {
    load()
  }, [load])

  // The list stays mounted while the editor is open next to it, so refetch on close or
  // the row just edited stays stale.
  const editorIsOpen = useRouterState(selectEditorIsOpen)
  const editorWasOpen = useRef(editorIsOpen)

  useEffect(() => {
    if (editorWasOpen.current && !editorIsOpen) load()
    editorWasOpen.current = editorIsOpen
  }, [editorIsOpen, load])

  return {
    events,
    customizations,
    // The actions hook writes through this for optimistic updates.
    setCustomizations,
    taxonomies,
    loadedAt,
    error,
    loading,
    load,
  }
}
