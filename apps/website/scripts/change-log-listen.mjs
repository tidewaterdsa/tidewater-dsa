#!/usr/bin/env node
/**
 * Local stand-in for the change log webhook. Sanity can't deliver webhooks to
 * localhost, so this follows the dataset's real-time listener and forwards each
 * mutation to the ingest route, signed the same way the webhook signs them.
 *
 *   npm run change-log:listen                              # astro dev on :4321
 *   npm run change-log:listen -- --url http://localhost:8787/api/change-log/ingest
 *
 * Reads PUBLIC_SANITY_PROJECT_ID, PUBLIC_SANITY_DATASET, SANITY_API_READ_TOKEN and
 * CHANGE_LOG_WEBHOOK_SECRET from .env. The dev server needs the same secret.
 */
import { existsSync } from "node:fs"
import { createClient } from "@sanity/client"
import { encodeSignatureHeader } from "@sanity/webhook"

const DEFAULT_URL = "http://localhost:4321/api/change-log/ingest"

// Same documents the production webhook's filter lets through.
const LISTEN_QUERY = `*[!(_id in path("_.**")) && _type != "sanity.previewUrlSecret"]`

const OPERATIONS = { appear: "create", update: "update", disappear: "delete" }

const parseArgs = (argv) => {
  const args = { url: DEFAULT_URL }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--url") args.url = argv[++i]
    else throw new Error(`Unknown argument: ${argv[i]}`)
  }
  return args
}

const loadEnv = () => {
  const envFile = new URL("../.env", import.meta.url)
  if (existsSync(envFile)) process.loadEnvFile(envFile)

  const required = [
    "PUBLIC_SANITY_PROJECT_ID",
    "PUBLIC_SANITY_DATASET",
    "SANITY_API_READ_TOKEN",
    "CHANGE_LOG_WEBHOOK_SECRET",
  ]
  const missing = required.filter((name) => !process.env[name]?.trim())
  if (missing.length > 0) {
    throw new Error(`Set ${missing.join(", ")} in apps/website/.env.`)
  }

  return {
    projectId: process.env.PUBLIC_SANITY_PROJECT_ID,
    dataset: process.env.PUBLIC_SANITY_DATASET,
    token: process.env.SANITY_API_READ_TOKEN,
    secret: process.env.CHANGE_LOG_WEBHOOK_SECRET.trim(),
  }
}

/** The body and headers the webhook would send for this mutation. */
const toDelivery = (event, dataset) => {
  const operation = OPERATIONS[event.transition]
  const body = JSON.stringify({
    operation,
    actor: event.identity ?? null,
    before: event.previous ?? null,
    after: operation === "delete" ? null : (event.result ?? null),
  })

  return {
    body,
    headers: {
      "content-type": "application/json",
      "sanity-transaction-id": event.transactionId,
      "sanity-transaction-time": event.timestamp,
      "sanity-dataset": dataset,
      "idempotency-key": event.eventId,
    },
  }
}

const forward = async (event, { url, dataset, secret }) => {
  const { body, headers } = toDelivery(event, dataset)
  const label = `${OPERATIONS[event.transition]} ${event.documentId}`

  try {
    const res = await fetch(url, {
      method: "POST",
      body,
      headers: {
        ...headers,
        "sanity-webhook-signature": await encodeSignatureHeader(
          body,
          Date.now(),
          secret
        ),
      },
    })
    const result = await res.text()
    console.log(`${res.status} ${label} ${result}`)
  } catch (err) {
    // Dev server down. The next delivery for this document records the gap.
    const reason = err instanceof Error ? err.message : String(err)
    console.error(`failed ${label}: ${reason}`)
  }
}

const main = () => {
  const args = parseArgs(process.argv.slice(2))
  const env = loadEnv()
  const client = createClient({
    projectId: env.projectId,
    dataset: env.dataset,
    token: env.token,
    apiVersion: "2026-04-10",
    useCdn: false,
  })

  // One at a time, in order, so the ingest's revision check sees them as they happened.
  let queue = Promise.resolve()

  client
    .listen(
      LISTEN_QUERY,
      {},
      {
        includeResult: true,
        includePreviousRevision: true,
        includeAllVersions: true,
        visibility: "query",
        events: ["welcome", "mutation", "reconnect"],
      }
    )
    .subscribe({
      next: (event) => {
        if (event.type === "welcome") {
          console.log(`Listening to ${env.dataset}, forwarding to ${args.url}`)
        } else if (event.type === "reconnect") {
          console.log("Connection lost, reconnecting...")
        } else {
          queue = queue.then(() => forward(event, { ...args, ...env }))
        }
      },
      error: (err) => {
        console.error(err instanceof Error ? err.message : err)
        process.exit(1)
      },
    })
}

try {
  main()
} catch (err) {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
}
