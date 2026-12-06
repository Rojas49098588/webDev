import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// In development the website (port 5173) forwards /api requests to the API
// server (port 3001), so the browser sees one site and the session cookie
// just works. When deployed, the API server serves the built website itself.
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': 'http://localhost:3001',
    },
  },
})
