-- Visual source discovery uses the same atomic NAVER accounting ledger but is
-- not a category-verification run. Rebuild the receipt table so the dedicated
-- source can be recorded without weakening any existing constraint.

PRAGMA defer_foreign_keys = ON;

CREATE TABLE provider_call_attempts_visual_source (
 id TEXT PRIMARY KEY, provider TEXT NOT NULL CHECK(provider='NAVER_LOCAL_SEARCH'), utc_day TEXT NOT NULL,
 region_code TEXT NOT NULL CHECK(region_code IN ('GWANGJU','JEONNAM')),
 source TEXT NOT NULL CHECK(source IN ('PENDING_VERIFICATION','CATEGORY_REVERIFICATION','PLACE_LIVENESS','TEMP_GEOCODE','CATEGORY_V2','VISUAL_SOURCE_DISCOVERY')),
 run_id TEXT REFERENCES naver_local_category_runs(id) ON DELETE RESTRICT,
 reserved_at TEXT NOT NULL, dispatch_started_at TEXT, finished_at TEXT,
 outcome TEXT NOT NULL DEFAULT 'PENDING' CHECK(outcome IN ('PENDING','SUCCEEDED','FAILED','UNKNOWN')), failure_code TEXT,
 FOREIGN KEY(provider,utc_day) REFERENCES provider_daily_quotas(provider,utc_day) ON DELETE RESTRICT,
 CHECK((outcome='PENDING' AND finished_at IS NULL) OR (outcome<>'PENDING' AND finished_at IS NOT NULL))
);

INSERT INTO provider_call_attempts_visual_source(id,provider,utc_day,region_code,source,run_id,reserved_at,dispatch_started_at,finished_at,outcome,failure_code)
 SELECT id,provider,utc_day,region_code,source,run_id,reserved_at,dispatch_started_at,finished_at,outcome,failure_code FROM provider_call_attempts;

DROP TABLE provider_call_attempts;
ALTER TABLE provider_call_attempts_visual_source RENAME TO provider_call_attempts;
CREATE INDEX provider_attempts_day_region_idx ON provider_call_attempts(provider,utc_day,region_code);
CREATE INDEX provider_attempts_run_idx ON provider_call_attempts(run_id);
