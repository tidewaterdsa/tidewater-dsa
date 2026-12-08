-- Small bits of bot state: the sync lock and the registered-commands fingerprint.

CREATE TABLE bot_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
