import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Everything the trainer records lives in localStorage, which is scoped to the
// *origin* — and the port is part of the origin. If Vite were allowed to fall
// back to 5174 because 5173 was busy, the app would silently come up with an
// empty history. `strictPort` makes that a loud failure instead: the dev server
// refuses to start rather than serving from an origin that has no data.
const PORT = 5173

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: { port: PORT, strictPort: true },
  preview: { port: PORT, strictPort: true },
})
