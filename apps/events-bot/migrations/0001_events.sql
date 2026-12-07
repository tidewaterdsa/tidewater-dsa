-- One row per Action Network event the bot has seen, and what it has posted
-- to Discord for it. Action Network is the source of truth; this table only
-- remembers which Discord event and message belong to which Action Network event.

CREATE TABLE events (
  an_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  url TEXT,
  location TEXT,
  starts_at TEXT NOT NULL,
  ends_at TEXT,
  state TEXT NOT NULL CHECK (state IN ('listed', 'cancelled', 'removed')),
  discord_event_id TEXT,
  -- Hash of the payload last sent; a mismatch means Discord needs an edit.
  event_fingerprint TEXT,
  message_id TEXT,
  message_fingerprint TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX events_starts_at ON events (starts_at);
