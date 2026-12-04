CREATE TABLE draftmatter_author_profiles (
  user_id TEXT PRIMARY KEY REFERENCES draftmatter_users(id) ON DELETE CASCADE,
  public_id UUID UNIQUE NOT NULL,
  details JSONB NOT NULL,
  published BOOLEAN NOT NULL DEFAULT false
);

CREATE TABLE draftmatter_account_closures (
  user_id TEXT PRIMARY KEY REFERENCES draftmatter_users(id) ON DELETE CASCADE,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
