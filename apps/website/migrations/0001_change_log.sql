-- Append-only record of every change made in the Studio. See "Change log" in the README.
--
-- Each row's `hash` covers its own columns plus `prev_hash`, so editing or removing a row
-- breaks every hash after it. Keep the hashed column list in sync with
-- src/lib/change-log/chain.ts and scripts/verify-change-log.mjs.

CREATE TABLE change_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recorded_at TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('change', 'gap', 'baseline', 'members', 'checkpoint')),
  occurred_at TEXT,
  transaction_id TEXT,
  delivery_id TEXT,
  document_id TEXT,
  base_id TEXT,
  document_type TEXT,
  document_title TEXT,
  operation TEXT CHECK (operation IS NULL OR operation IN ('create', 'update', 'delete')),
  actor_id TEXT,
  actor_name TEXT,
  rev_before TEXT,
  rev_after TEXT,
  changes TEXT,
  snapshot TEXT,
  detail TEXT,
  -- UNIQUE forces a single linear chain: two writers racing for the same head can't both win.
  prev_hash TEXT NOT NULL UNIQUE,
  hash TEXT NOT NULL UNIQUE
);

CREATE UNIQUE INDEX change_log_delivery
  ON change_log (transaction_id, document_id)
  WHERE kind = 'change';

CREATE INDEX change_log_document ON change_log (document_id, id);
CREATE INDEX change_log_base ON change_log (base_id, id);
CREATE INDEX change_log_actor ON change_log (actor_id, id);
CREATE INDEX change_log_kind ON change_log (kind, id);

CREATE TRIGGER change_log_no_update
  BEFORE UPDATE ON change_log
  BEGIN
    SELECT RAISE(ABORT, 'change_log is append-only');
  END;

CREATE TRIGGER change_log_no_delete
  BEFORE DELETE ON change_log
  BEGIN
    SELECT RAISE(ABORT, 'change_log is append-only');
  END;
