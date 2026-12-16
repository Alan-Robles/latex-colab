import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// En desarrollo, /parties/* (WebSocket de Yjs y archivos binarios) va al servidor
// local de Cloudflare (`npm run dev:server`, puerto 8787).
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/parties': { target: 'http://localhost:8787', ws: true, changeOrigin: true },
    },
  },
})
