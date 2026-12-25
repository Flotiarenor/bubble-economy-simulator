// Bundles local Three.js + OrbitControls into a classic IIFE script (lib/three-bundle.js)
// so both file:// direct-launch and http:// dev/preview can load 3D maps without ES module CORS issues.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outFile = path.join(root, 'lib', 'three-bundle.js');

const entryCode = `
import * as THREE from './lib/three/three.module.js';
import { OrbitControls } from './lib/three/addons/controls/OrbitControls.js';
if (typeof window !== 'undefined') {
  window.THREE_BUNDLE = { THREE, OrbitControls };
}
`;

await esbuild.build({
  stdin: {
    contents: entryCode,
    resolveDir: root,
    loader: 'js',
  },
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2020'],
  outfile: outFile,
});

console.log('Built', path.relative(root, outFile));
