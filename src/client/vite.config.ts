import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

// The browser only talks to Vite; Vite forwards /api/* to the Python backend (src/server).
// API_TARGET picks where that backend runs: this machine by default, or another laptop
// over Tailscale, e.g. API_TARGET=http://100.x.y.z:5181. Read from the shell (wins) or
// from .env.local / .env in the repo root.
const repoRoot = decodeURIComponent(new URL('../..', import.meta.url).pathname)

export default defineConfig(({ mode }) => {
  const target = loadEnv(mode, repoRoot, '').API_TARGET || 'http://127.0.0.1:5181'
  const api = { '/api': { target, changeOrigin: true } }
  console.log(`[vite] /api -> ${target}`)
  // The panel can also be opened on a phone through `tailscale serve` (HTTPS *.ts.net name),
  // which the browser needs for camera access. Vite rejects unknown Host headers by default.
  const shared = { host: '127.0.0.1', port: 5180, strictPort: true, proxy: api, allowedHosts: ['.ts.net'] }

  return {
    plugins: [react()],
    server: shared,
    preview: shared,
  }
})
