import { useCallback, useEffect, useMemo, useState } from "react"
import { useClient, useSchema } from "sanity"
import { SANITY_API_VERSION } from "@/lib/sanity-config"
import type { FieldChange, JsonObject, JsonValue } from "@/lib/change-log/types"
import type { ItemFor } from "./describe"
import { humanize, isObject, type RefTitle } from "./format"

const CONTEXT_QUERY = `{
  "document": coalesce(*[_id == $draftId][0], *[_id == $id][0]),
  "refs": *[_id in $refIds]{ _id, _type, "title": coalesce(title, name, label) }
}`

// Image and file references are described from their ids, no lookup needed.
const ASSET_REF = /^(image|file)-/

// An item key followed by more path means the edit was inside that item.
const NESTED_EDIT = /\[_key=="[^"]*"\]\./

interface ContextResult {
  document: JsonObject | null
  refs: { _id: string; _type: string; title: string | null }[]
}

const visitObjects = (
  value: JsonValue | undefined,
  visit: (obj: JsonObject) => void
): void => {
  if (Array.isArray(value)) {
    value.forEach((item) => visitObjects(item, visit))
  } else if (isObject(value)) {
    visit(value)
    Object.values(value).forEach((v) => visitObjects(v, visit))
  }
}

const indexItems = (
  value: JsonValue | undefined,
  into: Map<string, JsonObject>
) =>
  visitObjects(value, (obj) => {
    if (typeof obj._key === "string" && !into.has(obj._key))
      into.set(obj._key, obj)
  })

/**
 * The stored diff has ids, not names: fetches the titles of referenced
 * documents, and for edits inside a list item, the item it was in.
 */
const useChangeContext = (
  documentId: string | null,
  changes: FieldChange[]
): { itemFor: ItemFor; refTitle: RefTitle } => {
  const client = useClient({ apiVersion: SANITY_API_VERSION })
  const schema = useSchema()
  const [context, setContext] = useState<ContextResult | null>(null)

  const { ownItems, refIds, nested } = useMemo(() => {
    const items = new Map<string, JsonObject>()
    const refs = new Set<string>()
    for (const change of changes) {
      for (const value of [change.from, change.to]) {
        indexItems(value, items)
        visitObjects(value, (obj) => {
          if (typeof obj._ref === "string" && !ASSET_REF.test(obj._ref))
            refs.add(obj._ref)
        })
      }
    }
    return {
      ownItems: items,
      refIds: [...refs],
      nested: changes.some((change) => NESTED_EDIT.test(change.path)),
    }
  }, [changes])

  const id = nested && documentId ? documentId : ""

  useEffect(() => {
    if (!id && refIds.length === 0) return
    let cancelled = false

    client
      .fetch<ContextResult>(CONTEXT_QUERY, {
        id,
        draftId: `drafts.${id}`,
        refIds: refIds.flatMap((ref) => [ref, `drafts.${ref}`]),
      })
      .then((result) => !cancelled && setContext(result))
      .catch(() => !cancelled && setContext({ document: null, refs: [] }))

    return () => {
      cancelled = true
    }
  }, [client, id, refIds])

  const docItems = useMemo(() => {
    const items = new Map<string, JsonObject>()
    indexItems(context?.document ?? undefined, items)
    return items
  }, [context])

  const itemFor = useCallback<ItemFor>(
    (key) => ownItems.get(key) ?? docItems.get(key),
    [ownItems, docItems]
  )

  const refTitle = useCallback<RefTitle>(
    (ref) => {
      if (!context) return "…"
      const doc =
        context.refs.find((d) => d._id === ref) ??
        context.refs.find((d) => d._id === `drafts.${ref}`)
      if (!doc) return "A deleted document"
      return doc.title ?? schema.get(doc._type)?.title ?? humanize(doc._type)
    },
    [context, schema]
  )

  return { itemFor, refTitle }
}

export { useChangeContext }
