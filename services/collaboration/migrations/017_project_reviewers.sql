-- A one-use invitation becomes an expiring grant on a single project.
-- It never creates a workspace membership or an editable role override.
CREATE TABLE draftmatter_project_reviewers (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  email TEXT NOT NULL CHECK (char_length(email) BETWEEN 3 AND 320),
  token_digest TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL REFERENCES draftmatter_users(id),
  created_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL CHECK (expires_at > created_at),
  access_days INTEGER NOT NULL CHECK (access_days BETWEEN 1 AND 365),
  file_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  accepted_at TIMESTAMPTZ,
  accepted_by TEXT REFERENCES draftmatter_users(id),
  access_expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  FOREIGN KEY (workspace_id, project_id)
    REFERENCES draftmatter_projects(workspace_id, id) ON DELETE CASCADE,
  CHECK (
    (accepted_by IS NULL AND accepted_at IS NULL AND access_expires_at IS NULL) OR
    (accepted_by IS NOT NULL AND accepted_at IS NOT NULL AND access_expires_at IS NOT NULL
     AND access_expires_at > accepted_at)
  )
);

CREATE INDEX draftmatter_reviewers_by_project
  ON draftmatter_project_reviewers(workspace_id, project_id, created_at DESC);
CREATE UNIQUE INDEX draftmatter_reviewers_by_account
  ON draftmatter_project_reviewers(accepted_by, workspace_id, project_id)
  WHERE accepted_by IS NOT NULL AND revoked_at IS NULL;
