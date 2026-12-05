# Publishing a sandbox preprint

Build the standalone public DOI reader with `npm run build:papers`. Serve
`dist-papers/` on an HTTPS static host. Configure an index fallback for
paper URLs, including paths with dots like `/10.5072/zenodo.12345`.
Anyone can read the deposited PDF and HTML. The static host never receives
Zenodo credentials and only needs outbound browser access to the Zenodo public API.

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
can be removed by Zenodo. The test release publishes only final HTML and PDF.

Run `npm run test:zenodo` for the isolated browser test. Its provider is simulated;
the real Chromium PDF renderer, example export and reader are exercised.
