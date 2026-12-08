import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// Origins the bundle bakes in (see src/lib/config.ts). Dev values live in
// .env.development; production builds must provide real ones via build args.
const REQUIRED_IN_PROD = ['VITE_API_URL', 'VITE_SEARCH_URL'];

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  if (mode === 'production') {
    const fileEnv = loadEnv(mode, __dirname, '');
    for (const name of REQUIRED_IN_PROD) {
      const value = process.env[name] ?? fileEnv[name];
      if (!value) {
        throw new Error(
          `${name} must be set for a production build (see docs/DEPLOY.md) — ` +
            'without it the bundle would fall back to a dev origin.',
        );
      }
      if (value.includes('localhost') || value.includes('127.0.0.1')) {
        // Allowed (docs/DEPLOY.md documents a local prod-image smoke build),
        // but loud: a deploy pipeline should never see this.
        console.warn(`[vite] ${name}=${value} points at a local origin in a production build`);
      }
    }
  }
  return { plugins: [react()] };
});
