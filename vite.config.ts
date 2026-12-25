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
    // The v2 terminal loads the v5 chart build + panzoom from lib/ as classic
    // scripts. public/phase1/vendor holds the separate v4 build for phase1.html,
    // so copying the whole lib/ directory does not shadow it in dist.
    cpSync(resolve(root, 'lib'), resolve(root, 'dist/lib'), { recursive: true });
    cpSync(resolve(root, 'img'), resolve(root, 'dist/img'), { recursive: true });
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
    // Vitest writes short-lived temp files under tests/; do not let the dev
    // watcher crash on a locked temp file while tests are running.
    watch: {
      ignored: ['**/tests/**', '**/res/**', '**/dist/**'],
    },
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: true,
  },
});
