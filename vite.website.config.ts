import { readFileSync } from 'node:fs'
import path from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const publicDir = path.resolve(import.meta.dirname, 'public')
// The site shares artwork with the editor, but only the editor is installable.
const siteAssets = [
  'ai-claude-code.svg',
  'ai-mistral.svg',
  'ai-openai.svg',
  'draftmatter-pencil-mark.svg',
  'draftmatter-pencil-mark-monochrome.svg',
  'og.png',
]

export default defineConfig({
  root: path.resolve(import.meta.dirname, 'website'),
  publicDir,
  base: process.env.DRAFTMATTER_SITE_BASE || '/DraftMatter/',
  plugins: [
    react(),
    {
      name: 'website-artwork',
      apply: 'build',
      generateBundle() {
        for (const fileName of siteAssets) {
          this.emitFile({ type: 'asset', fileName, source: readFileSync(path.join(publicDir, fileName)) })
        }
      },
    },
  ],
  build: {
    copyPublicDir: false,
    outDir: path.resolve(import.meta.dirname, 'dist-website'),
    emptyOutDir: true,
  },
  server: {
    host: '127.0.0.1',
    port: 4174,
  },
})
