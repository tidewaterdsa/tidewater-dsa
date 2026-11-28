import { useCallback } from "react"
import { useClient } from "sanity"
import { SANITY_API_VERSION } from "@/lib/sanity-config"

const API_BASE = "/api/change-log"

const ERRORS_BY_STATUS: Record<number, string> = {
  401: "Your Studio session couldn't be read. Sign out of the Studio and back in.",
  403: "Only members of this Sanity project can view the change log.",
  503: "The change log isn't set up on this deployment yet.",
}

/** The Worker checks the editor's own Sanity token, so requests carry it. */
const useChangeLogApi = () => {
  const client = useClient({ apiVersion: SANITY_API_VERSION })

  return useCallback(
    async <T>(path: string, params?: URLSearchParams): Promise<T> => {
      const token = client.config().token
      if (!token) throw new Error(ERRORS_BY_STATUS[401])

      const query = params && params.size > 0 ? `?${params}` : ""
      const res = await fetch(`${API_BASE}${path}${query}`, {
        headers: { Authorization: `Bearer ${token}` },
      })

      if (!res.ok) {
        throw new Error(
          ERRORS_BY_STATUS[res.status] ?? `Request failed: ${res.status}`
        )
      }

      return (await res.json()) as T
    },
    [client]
  )
}

export { useChangeLogApi }
