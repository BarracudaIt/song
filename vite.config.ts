import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Relative base: the build works on GitHub Pages project sites too.
export default defineConfig({
  plugins: [react()],
  base: './',
  server: { host: '0.0.0.0', port: 3001, strictPort: true },
  preview: { host: '0.0.0.0', port: 3001, strictPort: true },
  // Il worker di Whisper usa import dinamici: serve il formato ES.
  worker: { format: 'es' },
})
