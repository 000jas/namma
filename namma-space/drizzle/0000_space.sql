CREATE TABLE IF NOT EXISTS spaces (
  id TEXT PRIMARY KEY NOT NULL,
  layout TEXT NOT NULL CHECK(json_valid(layout))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS pois (
  id TEXT PRIMARY KEY NOT NULL,
  space_id TEXT NOT NULL REFERENCES spaces(id),
  owner TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  floor TEXT NOT NULL,
  x REAL NOT NULL,
  z REAL NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS pois_by_space_owner ON pois(space_id, owner);
