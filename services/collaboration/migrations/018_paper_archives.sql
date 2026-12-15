-- Retired IDs must not bind an old desktop copy to an unrelated new paper.
CREATE TABLE draftmatter_paper_archives (
  workspace_id TEXT NOT NULL REFERENCES draftmatter_workspaces(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL,
  name TEXT,
  doi TEXT,
  digest TEXT,
  purge_pending BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY(workspace_id, project_id)
);
