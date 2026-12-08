-- RSVP bookkeeping. No names, emails or phone numbers: those go straight to
-- Action Network.

-- Opt-in "Remember me", for one-click RSVPs. Removed by /forgetme, or after a
-- year unused.
CREATE TABLE members (
  discord_id TEXT PRIMARY KEY,
  an_person_id TEXT NOT NULL,
  remembered_at TEXT NOT NULL,
  last_used_at TEXT NOT NULL
);

-- RSVPs made through the bot, for /myrsvps and Cancel. Deleted with the event.
CREATE TABLE rsvps (
  discord_id TEXT NOT NULL,
  an_event_id TEXT NOT NULL,
  an_person_id TEXT,
  an_attendance_id TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (discord_id, an_event_id)
);
