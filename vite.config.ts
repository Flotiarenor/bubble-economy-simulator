import { defineConfig } from 'vite';
import { cpSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));

// The accepted v2 terminal stays as classic scripts on the main page while the
// Phase 1 engine console is a normal Vite module entry. Vite leaves classic
// scripts unbundled, so copy their runtime files beside the generated pages.
const copyTerminalRuntime = {
  name: 'copy-terminal-runtime',
  closeBundle() {
    cpSync(resolve(root, 'js'), resolve(root, 'dist/js'), { recursive: true });
    cpSync(resolve(root, 'lib/panzoom.min.js'), resolve(root, 'dist/lib/panzoom.min.js'));
  },
};

// Main page is the accepted v2 terminal shell. `/phase1.html` is the separate
// development console wired to the new TypeScript engine until the adapter and
// engine support the full terminal's multi-asset data contract.
export default defineConfig({
  base: './',
  plugins: [copyTerminalRuntime],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      input: {
        main: resolve(root, 'index.html'),
        phase1: resolve(root, 'phase1.html'),
      },
    },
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
