-- Temporary private ZIP parts are separate from synchronized project versions.
-- A disconnected or deleted account immediately loses access to its uploads.
CREATE TABLE draftmatter_zenodo_uploads (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  environment TEXT NOT NULL,
  size INTEGER NOT NULL CHECK (size BETWEEN 4 AND 1002097152),
  hashes JSONB NOT NULL DEFAULT '[]'::jsonb,
  expires_at TIMESTAMPTZ NOT NULL,
  FOREIGN KEY (user_id, environment) REFERENCES draftmatter_zenodo_connections(user_id, environment) ON DELETE CASCADE
);
