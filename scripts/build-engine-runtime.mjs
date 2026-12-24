// Builds the browser runtime that the classic v2 terminal scripts load:
//   src/bridge/browser.ts  ->  public/engine-v2/runtime.js  (IIFE, window.EngineV2)
// Run directly (`npm run build:runtime`) or through predev/prebuild/pretest.
import { build } from 'esbuild';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outfile = resolve(root, 'public/engine-v2/runtime.js');

await build({
  entryPoints: [resolve(root, 'src/bridge/browser.ts')],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2020',
  outfile,
  minify: true,
  legalComments: 'none',
  logLevel: 'info',
  banner: {
    js: '/* Generated from src/bridge/browser.ts by scripts/build-engine-runtime.mjs. Do not edit by hand. */',
  },
});
