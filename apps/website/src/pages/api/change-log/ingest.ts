import type { APIRoute } from "astro"
import { isValidSignature, SIGNATURE_HEADER_NAME } from "@sanity/webhook"
import { isIgnoredType } from "@/lib/change-log/documents"
import { recordDelivery } from "@/lib/change-log/ingest"
import { jsonResponse } from "@/lib/change-log/http"
import { sanityConfig } from "@/lib/change-log/sanity-api"
import type { Operation, SanityDocumentJson } from "@/lib/change-log/types"

/** The projection set on the webhook in Sanity Manage. See "Change log" in the README. */
interface WebhookPayload {
  operation?: Operation
  actor?: string | null
  before?: SanityDocumentJson | null
  after?: SanityDocumentJson | null
}

const OPERATIONS = new Set<string>(["create", "update", "delete"])

const parsePayload = (body: string): WebhookPayload | null => {
  try {
    return JSON.parse(body) as WebhookPayload
  } catch {
    return null
  }
}

const normalizeTime = (raw: string | null): string | null => {
  if (!raw) return null
  const time = new Date(raw)
  return Number.isNaN(time.getTime()) ? raw : time.toISOString()
}

// 4xx tells Sanity not to retry, so only use it for requests that will never succeed.
export const POST: APIRoute = async ({ request, locals }) => {
  const env = locals.runtime?.env
  const db = env?.CHANGE_LOG_DB
  const secret = env?.CHANGE_LOG_WEBHOOK_SECRET?.trim()

  if (!env || !db || !secret) {
    return jsonResponse({ error: "Change log is not configured." }, 503)
  }

  const body = await request.text()
  const signature = request.headers.get(SIGNATURE_HEADER_NAME)

  if (!signature) {
    return jsonResponse(
      { error: `Missing ${SIGNATURE_HEADER_NAME} header.` },
      401
    )
  }

  if (!(await isValidSignature(body, signature, secret))) {
    return jsonResponse({ error: "Invalid signature." }, 401)
  }

  const dataset = request.headers.get("sanity-dataset")
  if (dataset && dataset !== sanityConfig().dataset) {
    return jsonResponse(
      {
        error: `This deployment logs ${sanityConfig().dataset}, not ${dataset}.`,
      },
      400
    )
  }

  const payload = parsePayload(body)
  const doc = payload?.after ?? payload?.before

  if (
    !payload?.operation ||
    !OPERATIONS.has(payload.operation) ||
    !doc?._id ||
    !doc._type
  ) {
    return jsonResponse(
      {
        error:
          "Payload is missing operation, before, or after. Check the webhook projection.",
      },
      400
    )
  }

  if (isIgnoredType(doc._type)) {
    return jsonResponse({ ignored: true })
  }

  try {
    const result = await recordDelivery(
      { ...env, CHANGE_LOG_DB: db },
      {
        deliveryId: request.headers.get("idempotency-key"),
        transactionId:
          request.headers.get("sanity-transaction-id") ??
          payload.after?._rev ??
          null,
        occurredAt: normalizeTime(
          request.headers.get("sanity-transaction-time")
        ),
        operation: payload.operation,
        actorId: payload.actor ?? null,
        before: payload.before ?? null,
        after: payload.after ?? null,
      }
    )

    if (result.status === "duplicate") {
      return jsonResponse({ duplicate: true })
    }

    if (result.alert) locals.runtime.ctx.waitUntil(result.alert)
    return jsonResponse({ recorded: result.ids })
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error"
    console.error("[change-log] ingest failed:", message)
    return jsonResponse({ error: message }, 500)
  }
}
