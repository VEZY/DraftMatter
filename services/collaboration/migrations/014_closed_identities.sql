CREATE TABLE draftmatter_closed_identities (
  digest TEXT PRIMARY KEY,
  expires_at TIMESTAMPTZ NOT NULL
);
