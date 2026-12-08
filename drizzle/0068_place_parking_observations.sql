-- Source-attributed parking observations. Separate from any administrator- or
-- public-data-confirmed parking information on purpose: these rows record what a
-- named external source published about venue parking, with the quote and dates
-- needed for honest labeling. Multiple availability tokens may apply at once
-- (e.g. no dedicated lot but a public lot nearby), stored comma-joined.
CREATE TABLE place_parking_observations (
  id TEXT PRIMARY KEY,
  place_id TEXT NOT NULL REFERENCES places(id) ON DELETE CASCADE,
  availability TEXT NOT NULL,
  source_publisher TEXT NOT NULL,
  source_url TEXT NOT NULL,
  source_quote TEXT NOT NULL,
  source_published_at TEXT,
  observed_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(place_id, source_url),
  CHECK(length(availability) > 0)
);

CREATE INDEX place_parking_observations_place_idx ON place_parking_observations(place_id);
