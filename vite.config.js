import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { goatcounterPlugin } from './scripts/goatcounter-tag.mjs'

// Frontend lives in /client, builds to /dist which Express serves in production.
//
// The GoatCounter plugin is what decides whether the built page contacts a third
// party; it writes nothing unless GOATCOUNTER_ENABLE=1 is set for the build. See
// scripts/goatcounter-tag.mjs for why that decision is made here and not at runtime.
export default defineConfig({
  root: 'client',
  plugins: [react(), goatcounterPlugin()],
  build: { outDir: '../dist', emptyOutDir: true },
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:3001' }
  }
})
