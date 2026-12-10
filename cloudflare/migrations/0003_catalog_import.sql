CREATE TABLE catalog_import (
  id TEXT PRIMARY KEY,
  base TEXT NOT NULL CHECK (base IN ('2025', '2026')),
  owner TEXT NOT NULL,
  expected_chunks INTEGER NOT NULL CHECK (expected_chunks BETWEEN 1 AND 400),
  -- Updated when published so a retried finish returns the original outcome.
  finished_at TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE catalog_import_part (
  import_id TEXT NOT NULL REFERENCES catalog_import(id) ON DELETE CASCADE,
  part INTEGER NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY(import_id, part)
);
