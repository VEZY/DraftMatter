# Publishing a sandbox preprint

Build the standalone public DOI reader with `npm run build:papers`. Serve
`dist-papers/` on an HTTPS static host. Configure an index fallback for
paper URLs, including paths with dots like `/10.5072/zenodo.12345`.
Anyone can read the deposited PDF and HTML. The static host never receives
Zenodo credentials and only needs outbound browser access to the Zenodo public API.
In a numbered manuscript, the reader measures the visible lines after fonts load
and when the viewport changes. It also works with earlier deposits that included
paragraph markers. The reader keeps the manuscript frame script-free. A newly
deposited HTML file includes the same offline layout code, pinned by SHA-256,
so its line numbers also work when the file is downloaded.

Register a **confidential** developer application in the [Zenodo Sandbox](https://sandbox.zenodo.org/account/settings/applications/clients/new/).
Use the exact redirect URI `http://127.0.0.1:4173/api/zenodo/callback`.
Production Zenodo credentials do not work in the sandbox. Configure the following
server environment variables (or use a mode-600 environment file outside the
repository and set `DM_ZENODO_ENV_FILE` to its absolute path).

- `ZENODO_SANDBOX_CLIENT_ID`
- `ZENODO_SANDBOX_CLIENT_SECRET`
- `DM_PAPERS_ORIGIN` — public HTTPS origin of the standalone reader, default
  `https://papers.draftmatter.eu`.

With dependencies installed and Playwright Chromium available, run
`npm run dev:zenodo` on the Mac. Open `http://127.0.0.1:4173/demo`.
In Export, use the stored computed results for the example if the current-results
check blocks export. Open **Zenodo Sandbox**, preview the manuscript and confirm
the listed authors, files and CC BY 4.0 license. Connect in the Zenodo tab, return
to the paper and choose **Publish preprint**. The notice includes the DOI reader
URL in its description and related identifiers. The reader also accepts the
concept DOI when Zenodo resolves it to a published version with a matching backlink.

This operator runs on loopback. Authorization, draft IDs and retry state are held
in memory for up to eight hours. If the operator restarts during a deposit, check
the author's Zenodo uploads before starting another. Sandbox records and test DOIs
can be removed by Zenodo. Deposits include final HTML and PDF. When files are selected, project.zip preserves their relative paths and contains the clean version of any Markdown manuscript.

DraftMatter accepts up to 1 GB of selected project files per deposit. It checks
the selection before upload. Markdown files larger than 32 MiB with embedded
review records require a clean copy. Small ZIPs can travel inline. Larger ZIPs
transfer in verified 8 MiB parts, independently of the 24 MiB request limit for
the HTML manuscript and metadata. The deposit sends a single `project.zip` to
Zenodo. Cancel a transfer before the publication request starts to abort it.

Run `npm run test:zenodo` for the isolated browser test. Its provider is simulated;
the real Chromium PDF renderer, example export and reader are exercised.

## Hosted accounts and real preprints

For the single-host deployment, follow the [reader and renderer setup](../../deploy/single-host/zenodo/README.md).
For multipart deposits deploy migration `016_zenodo_uploads.sql`, the file
object store, the collaboration service and its proxy routes together. Hosted
transfers use private temporary objects. Abandoned uploads expire after one
hour of inactivity. The loopback server uses a temporary file per session.

Hosted publishing is optional. The collaboration service uses one grant for each
DraftMatter account and Zenodo environment. Authors can connect while waiting for
their alpha invitation. Publishing requires an admitted account and an explicit
publication action. Subsequent papers reuse the authorization. A provider grant
that expires without a usable refresh token, or is revoked at Zenodo, requires
reconnection. Disconnecting in DraftMatter erases its local token copy. Authors
can also revoke the grant in their Zenodo account.

Register separate confidential OAuth applications at
[Zenodo](https://zenodo.org/account/settings/applications/) and
[Zenodo Sandbox](https://sandbox.zenodo.org/account/settings/applications/).
Register the exact web callback, normally
`https://app.draftmatter.eu/settings/zenodo/callback`. The app requests
`deposit:write deposit:actions` after the author chooses Connect.
Keycloak and Zenodo have separate identities and credentials.

On the collaboration service configure these private environment values:

- `DM_ZENODO_ENVIRONMENT`: explicitly `sandbox` or `production`. An empty value disables the integration.
- `DM_ZENODO_CLIENT_ID` and `DM_ZENODO_CLIENT_SECRET`: credentials from the matching provider.
- `DM_ZENODO_ENCRYPTION_KEY`: base64 encoding of 32 random bytes, e.g. generated with `openssl rand -base64 32`. Preserve this key in operator backups. Replacing it invalidates credentials encrypted with the previous key.
- `DM_ZENODO_APP_ORIGIN`: trusted HTTPS web application origin, also listed in `DM_ALLOWED_ORIGINS`. Defaults to `https://app.draftmatter.eu`.
- `DM_PAPERS_ORIGIN`: public reader deployment, normally `https://papers.draftmatter.eu`.
- `DM_ZENODO_RENDERER_URL`: private PDF renderer address, normally `http://zenodo-renderer:4175/render`.

The reader must serve its SPA at DOI paths before publication. Hosted mode checks
the reader before creating a draft. The publication action creates a new CC BY
4.0 preprint record. A retry of the same files for the same account resumes the
saved draft. This action does not create a new version of an existing Zenodo
record. Each publication uses the version DOI confirmed by the selected provider.
Sandbox and production records, credentials, and identifiers are separate.

The public creator list follows the manuscript's author order and includes the
ORCID and affiliations each author supplied in the manuscript. The Zenodo
deposition API accepts one affiliation text field per creator, so multiple
institutions are separated by a semicolon. The PDF preserves their individual
affiliation numbers.

OAuth tokens are encrypted with AES-256-GCM in PostgreSQL, bound to the
DraftMatter account and provider, and excluded from account exports. Erasing
the account cascades to its connection and deposit tracking rows. Zenodo
operates its own archive of published records.
