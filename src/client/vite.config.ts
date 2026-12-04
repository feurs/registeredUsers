import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// The Python backend (src/server) runs on 5181; the browser only talks to Vite.
const api = { '/api': 'http://127.0.0.1:5181' }

export default defineConfig({
  plugins: [react()],
  server: { host: '127.0.0.1', port: 5180, strictPort: true, proxy: api },
  preview: { host: '127.0.0.1', port: 5180, strictPort: true, proxy: api },
})
