#!/usr/bin/env node
/**
 * Re-derives every hash in the change log and checks it links up from the first entry.
 * Pass the checkpoint hashes posted to Discord with --expect to prove the log wasn't
 * rewritten wholesale (a rewrite can recompute every hash, but not the ones already posted).
 *
 *   node scripts/verify-change-log.mjs                       # production
 *   node scripts/verify-change-log.mjs --env staging
 *   node scripts/verify-change-log.mjs --local
 *   node scripts/verify-change-log.mjs --expect <hash> --expect <hash>
 */
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"

const GENESIS_HASH = "0".repeat(64)
const PAGE_SIZE = 1000

// Keep in sync with HASHED_COLUMNS in src/lib/change-log/chain.ts.
const HASHED_COLUMNS = [
  "recorded_at",
  "kind",
  "occurred_at",
  "transaction_id",
  "delivery_id",
  "document_id",
  "base_id",
  "document_type",
  "document_title",
  "operation",
  "actor_id",
  "actor_name",
  "rev_before",
  "rev_after",
  "changes",
  "snapshot",
  "detail",
]

const parseArgs = (argv) => {
  const args = { env: null, local: false, expect: [] }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--env") args.env = argv[++i]
    else if (argv[i] === "--local") args.local = true
    else if (argv[i] === "--expect") args.expect.push(argv[++i])
    else throw new Error(`Unknown argument: ${argv[i]}`)
  }
  return args
}

const query = (args, sql) => {
  const out = execFileSync(
    "npx",
    [
      "wrangler",
      "d1",
      "execute",
      "CHANGE_LOG_DB",
      args.local ? "--local" : "--remote",
      ...(args.env ? ["--env", args.env] : []),
      "--json",
      "--command",
      sql,
    ],
    {
      encoding: "utf8",
      maxBuffer: 1024 * 1024 * 1024,
      stdio: ["ignore", "pipe", "inherit"],
    }
  )
  return JSON.parse(out)[0].results
}

const hashRow = (prevHash, values) =>
  createHash("sha256")
    .update(JSON.stringify([prevHash, ...values]))
    .digest("hex")

const main = () => {
  const args = parseArgs(process.argv.slice(2))
  const expected = new Set(args.expect)
  const checkpoints = new Map()

  let prevHash = GENESIS_HASH
  let afterId = 0
  let count = 0

  for (;;) {
    // wrangler's --json prints NULL as the string "null", so let SQLite encode the
    // hashed columns itself and keep real nulls distinct.
    const rows = query(
      args,
      `SELECT id, kind, prev_hash, hash, json_array(${HASHED_COLUMNS.join(", ")}) AS hashed
       FROM change_log WHERE id > ${afterId} ORDER BY id LIMIT ${PAGE_SIZE}`
    )

    for (const row of rows) {
      if (row.prev_hash !== prevHash) {
        throw new Error(
          `Entry #${row.id} doesn't link to the entry before it (one was removed or reordered)`
        )
      }
      if (hashRow(prevHash, JSON.parse(row.hashed)) !== row.hash) {
        throw new Error(
          `Entry #${row.id} doesn't match its hash (its contents were changed)`
        )
      }
      if (row.kind === "checkpoint") checkpoints.set(row.hash, row.id)

      prevHash = row.hash
      afterId = row.id
      count++
    }

    if (rows.length < PAGE_SIZE) break
  }

  const missing = [...expected].filter((hash) => !checkpoints.has(hash))
  if (missing.length > 0) {
    throw new Error(
      `These posted checkpoint hashes aren't in the log, so it was rewritten:\n  ${missing.join("\n  ")}`
    )
  }

  console.log(`✔ ${count} entries verified. Head hash ${prevHash}`)
  for (const hash of expected) {
    console.log(`✔ checkpoint #${checkpoints.get(hash)} matches ${hash}`)
  }
}

try {
  main()
} catch (err) {
  console.error(`✘ ${err.message}`)
  process.exit(1)
}
