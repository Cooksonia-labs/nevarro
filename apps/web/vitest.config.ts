/// <reference types="vitest" />
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    setupFiles: ['./tests/setup.ts'],
    globals: true,
    include: ['tests/**/*.test.{ts,tsx}'],
    // Mirrors .env.development — vitest runs in mode "test" and doesn't load
    // that file, but modules read these via src/lib/config.ts at import time.
    env: {
      VITE_API_URL: 'http://localhost:3000',
      VITE_SEARCH_URL: 'http://localhost:8090',
    },
  },
});
