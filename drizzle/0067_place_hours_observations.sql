-- Source-attributed hours observations. Separate from place_operating_hours on purpose:
-- administrator-confirmed rows keep their trust level, while these rows record what a
-- named external source published, with the quote and dates needed for honest labeling.
CREATE TABLE place_hours_observations (
  id TEXT PRIMARY KEY,
  place_id TEXT NOT NULL REFERENCES places(id) ON DELETE CASCADE,
  weekday INTEGER NOT NULL CHECK(weekday BETWEEN 0 AND 6),
  opens_at TEXT,
  closes_at TEXT,
  is_closed INTEGER NOT NULL DEFAULT 0 CHECK(is_closed IN (0, 1)),
  note TEXT,
  source_publisher TEXT NOT NULL,
  source_url TEXT NOT NULL,
  source_quote TEXT NOT NULL,
  source_published_at TEXT,
  observed_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(place_id, weekday, source_url),
  CHECK((is_closed = 1 AND opens_at IS NULL AND closes_at IS NULL) OR (is_closed = 0 AND opens_at IS NOT NULL AND closes_at IS NOT NULL))
);

CREATE INDEX place_hours_observations_place_idx ON place_hours_observations(place_id, weekday);
