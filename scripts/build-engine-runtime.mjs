// Builds the browser runtime that the terminal scripts load:
//   src/bridge/browser.ts -> js/engine-runtime.js (for direct file:// index.html & dist/js/)
//                         -> public/engine-v2/runtime.js (compatibility mirror for legacy tests)
// Run directly (`npm run build:runtime`) or through predev/prebuild/pretest.
import { copyFileSync, mkdirSync } from 'node:fs';
import { build } from 'esbuild';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const directOutfile = resolve(root, 'js/engine-runtime.js');
const compatOutfile = resolve(root, 'public/engine-v2/runtime.js');

await build({
  entryPoints: [resolve(root, 'src/bridge/browser.ts')],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2020',
  outfile: directOutfile,
  minify: true,
  legalComments: 'none',
  logLevel: 'info',
  banner: {
    js: '/* Generated from src/bridge/browser.ts by scripts/build-engine-runtime.mjs. Do not edit by hand. */',
  },
});

mkdirSync(dirname(compatOutfile), { recursive: true });
copyFileSync(directOutfile, compatOutfile);
