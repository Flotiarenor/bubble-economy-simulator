import { defineConfig } from 'vite';

// The Phase 1 console is a plain static build. `base: './'` keeps the built
// index.html usable from any static path (dist opened through preview or a
// simple static server); dev serves the same entry at the Vite URL.
export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: false,
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: true,
  },
});
