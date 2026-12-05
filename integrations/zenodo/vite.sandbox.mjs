import { defineConfig } from 'vite'
import { loadEnvFile } from 'node:process'
import react from '@vitejs/plugin-react'
import { sandboxPublisher } from './publisher.mjs'

// Read secrets only on the server, from a private file outside the repository.
if (process.env.DM_ZENODO_ENV_FILE) loadEnvFile(process.env.DM_ZENODO_ENV_FILE)
const origin = 'http://127.0.0.1:4173'
export default defineConfig({
  plugins: [react(), {
    name: 'draftmatter-zenodo-sandbox',
    configureServer(server) {
      server.middlewares.use(sandboxPublisher({ localOrigin: origin,
        readerOrigin: process.env.DM_PAPERS_ORIGIN || 'https://papers.draftmatter.eu',
        resumeDraftId: process.env.DM_ZENODO_EMPTY_DRAFT_ID,
        clientId: process.env.ZENODO_SANDBOX_CLIENT_ID, clientSecret: process.env.ZENODO_SANDBOX_CLIENT_SECRET }))
    },
  }],
  define: { 'import.meta.env.VITE_DM_ZENODO_SANDBOX': 'true' },
  server: { host: '127.0.0.1', port: 4173, strictPort: true },
})
