import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  root: fileURLToPath(new URL('./reader/', import.meta.url)),
  publicDir: fileURLToPath(new URL('../../public/', import.meta.url)),
  plugins: [react()],
  build: { outDir: fileURLToPath(new URL('../../dist-papers', import.meta.url)), emptyOutDir: true, copyPublicDir: false },
})
