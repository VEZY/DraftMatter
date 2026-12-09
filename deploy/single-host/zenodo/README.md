# Enable hosted Zenodo publishing

The public reader can run independently. Point `papers.draftmatter.eu` at the
edge server, set `DM_PAPERS_SITE=on` in the private deployment environment and
apply the release. Caddy serves the reader and provisions TLS. Check the home
page and the existing [Sandbox example](https://papers.draftmatter.eu/10.5072/zenodo.655173)
from outside the VPS. The manuscript, PDF and link back to its Zenodo record
should open. The reader needs no OAuth client or private credentials.

To enable deposits, register a confidential OAuth application with the chosen
Zenodo service. Register the exact callback
`https://app.draftmatter.eu/settings/zenodo/callback`. Put the provider client
ID, secret, application origin, environment and encryption key in the private
deployment environment. Set `DM_ZENODO_ENVIRONMENT=production`,
`DM_ZENODO_CLIENT_ID`, `DM_ZENODO_CLIENT_SECRET` and
`DM_ZENODO_ENCRYPTION_KEY` (32 random bytes, base64 encoded).
Use `DM_ZENODO_ENVIRONMENT=sandbox` and a separate OAuth application for a test.
Keep the encryption key in the operator's recoverable secret store.
Set `COMPOSE_PROFILES=zenodo` for the deployment. The collaboration service
calls the renderer through its private Compose network. Leave port 4175
unpublished. The registration helper text is part of the Keycloak user profile.
Reapply the managed alpha profile to update an existing realm's registration form.

## Verify the renderer locally

From the source checkout, build the image and exercise its HTML and PDF paths.

```sh
docker build -f integrations/zenodo/Dockerfile.renderer -t draftmatter-renderer-check .
docker run --rm --init --network none --read-only --cap-drop ALL \
  --security-opt no-new-privileges \
  --security-opt seccomp=./deploy/single-host/zenodo/browser-seccomp.json \
  --tmpfs /tmp:rw,noexec,nosuid,size=192m --shm-size=128m \
  --memory=768m --pids-limit=192 --cpus=1.5 \
  draftmatter-renderer-check node integrations/zenodo/renderer-smoke.mjs
```

The profile derives from the [Playwright 1.61.1 Docker seccomp profile](https://github.com/microsoft/playwright/blob/v1.61.1/utils/docker/seccomp_profile.json)
(Microsoft, Apache License 2.0). It also allows the sandboxed Chromium child to
call `chroot` in its user namespace. The outer container runs as the Node user
with all capabilities dropped. The PDF renderer receives only publication
content, author names and public links.
