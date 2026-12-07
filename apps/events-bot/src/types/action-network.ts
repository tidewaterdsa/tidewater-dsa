export interface ActionNetworkLocation {
  venue?: string
  address_lines?: string[]
  locality?: string
}

/**
 * A single event from the Action Network API. Matches their response shape, not ours.
 * Translated to `ChapterEvent` at the boundary in `src/lib/action-network.ts`.
 *
 * `start_date` and `end_date` are local wall-clock times despite the trailing "Z".
 */
export interface ActionNetworkEvent {
  identifiers?: string[]
  title?: string
  browser_url?: string
  start_date?: string
  end_date?: string
  /** "confirmed" | "tentative" | "cancelled" | "pending_approval" */
  status?: string
  /** Hidden in Action Network's own UI. */
  "action_network:hidden"?: boolean
  location?: ActionNetworkLocation
}
