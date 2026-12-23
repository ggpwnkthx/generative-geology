import {defineConfig} from 'vite';

// The viewer is served from its own directory and built into the repository's dist/ folder.
// During development /api is proxied to the local service, so the page and the API share an origin.
export default defineConfig({
  base: './',
  build: {
    outDir: '../../dist/viewer',
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8787',
        changeOrigin: true,
        rewrite: path => path.replace(/^\/api/, ''),
      },
    },
  },
});
