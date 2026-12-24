import {defineConfig} from 'vite';

// The viewer is served from its own directory and built into the repository's dist/ folder.
// During development /api is proxied to the local service, so the page and the API share an origin.

// The proxy follows the service's own configuration (PGS_HOST, PGS_PORT), so `bun run dev` and
// `PGS_PORT=9000 bun run dev` agree about where the service is. This file is type-checked without
// node types, so the environment is read through globalThis rather than through `process`.
const env: Record<string, string | undefined> =
  (globalThis as {process?: {env?: Record<string, string | undefined>}}).process?.env ?? {};
const host = env['PGS_HOST'] ?? '127.0.0.1';
const port = Number(env['PGS_PORT'] ?? 8787);
const servicePort = Number.isInteger(port) && port > 0 && port < 65536 ? port : 8787;
const serviceUrl = host.includes(':') ? `http://[${host}]:${servicePort}` : `http://${host}:${servicePort}`;

// `bun run dev` runs the repository's own checks beside the servers and says where to read them.
// Under `bun run dev:viewer` alone nothing is there, and the page says so.
const checksPort = Number(env['PGS_CHECKS_PORT']);
const checksProxy = Number.isInteger(checksPort) && checksPort > 0 ? {'/host-checks': `http://127.0.0.1:${checksPort}`} : {};

export default defineConfig({
  base: './',
  build: {
    outDir: '../../dist/viewer',
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    proxy: {
      ...checksProxy,
      '/api': {
        target: serviceUrl,
        changeOrigin: true,
        rewrite: path => path.replace(/^\/api/, ''),
      },
    },
  },
});
