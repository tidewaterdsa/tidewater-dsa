-- Reminders already posted, so a repeated or retried run never posts one
-- twice. Their messages are deleted if the event is taken down.
CREATE TABLE reminders (
  an_event_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('week', 'day')),
  message_id TEXT NOT NULL,
  sent_at TEXT NOT NULL,
  PRIMARY KEY (an_event_id, kind)
);
