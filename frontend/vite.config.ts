/// <reference types="vitest/config" />
import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Read the repository's .env, but expose only these public names to the browser bundle.
  envDir: '..',
  envPrefix: ['VITE_', 'SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY'],
  server: {
    port: 5173,
    // The browser calls same-origin /api; Vite forwards it to FastAPI, so the backend needs no CORS.
    proxy: Object.fromEntries(['/api', '/health'].map(path => [path, process.env.API_PROXY_TARGET ?? 'http://127.0.0.1:8000'])),
  },
  test: {environment: 'jsdom', globals: true, testTimeout: 20000, setupFiles: ['tests/setup.ts'], css: false},
});
