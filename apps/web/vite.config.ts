import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Point the dev console at another API, e.g. a simulation server: HEDGENT_API=http://localhost:3273 pnpm dev
const api = process.env.HEDGENT_API ?? 'http://localhost:3001';

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/healthz': api,
      '/v1': api,
    },
  },
});
