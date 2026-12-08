-- Source-attributed phone observations. Separate from the permit-verified
-- phone column on purpose: these rows record what a named external source
-- published as the venue's phone number, with the quote and dates needed for
-- honest labeling. Displayed only when no confirmed phone exists.
CREATE TABLE place_phone_observations (
  id TEXT PRIMARY KEY,
  place_id TEXT NOT NULL REFERENCES places(id) ON DELETE CASCADE,
  phone TEXT NOT NULL,
  source_publisher TEXT NOT NULL,
  source_url TEXT NOT NULL,
  source_quote TEXT NOT NULL,
  source_published_at TEXT,
  observed_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(place_id, source_url),
  CHECK(length(phone) >= 9)
);

CREATE INDEX place_phone_observations_place_idx ON place_phone_observations(place_id);
