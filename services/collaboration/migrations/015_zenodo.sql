CREATE TABLE draftmatter_zenodo_connections (
  user_id TEXT NOT NULL REFERENCES draftmatter_users(id) ON DELETE CASCADE,
  environment TEXT NOT NULL,
  encrypted_tokens TEXT,
  state_hash TEXT,
  state_expires_at TIMESTAMPTZ,
  PRIMARY KEY (user_id, environment)
);
CREATE TABLE draftmatter_zenodo_deposits (
  user_id TEXT NOT NULL REFERENCES draftmatter_users(id) ON DELETE CASCADE,
  environment TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  job JSONB NOT NULL,
  PRIMARY KEY (user_id, environment, content_hash)
);
