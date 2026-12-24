// Generates a frozen, reproducible synthetic reference world line for the
// 1985-01..1990-12 stock market. This is NOT real history and NOT the old
// prototype's exact random trajectory: the old beta/index/base-growth shape is
// used only as a deterministic calibration input. Runtime never regenerates it.
//
// Run: node scripts/generate-legacy72-reference.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outfile = resolve(root, 'src/engine/multi/data/legacy72Reference.ts');
const TURNS = 72;

// Old prototype stock definitions: beta/noise shape only. Old prices were in
// 万元/share; the engine's canonical internal unit is yen, so ×10000 here.
const STOCKS = [
  { id: 'S-001', ticker: 'A', name: '大和商社', betaBp: 6000, noiseBp: 300 },
  { id: 'S-002', ticker: 'B', name: '东海银行', betaBp: 10000, noiseBp: 300 },
  { id: 'S-003', ticker: 'C', name: '东洋地产', betaBp: 15000, noiseBp: 450 },
  { id: 'S-004', ticker: 'D', name: '三菱商事', betaBp: 6500, noiseBp: 300 },
  { id: 'S-005', ticker: 'E', name: '三井物产', betaBp: 7000, noiseBp: 320 },
  { id: 'S-006', ticker: 'F', name: '住友银行', betaBp: 9500, noiseBp: 280 },
  { id: 'S-007', ticker: 'G', name: '富士银行', betaBp: 9000, noiseBp: 280 },
  { id: 'S-008', ticker: 'H', name: '野村证券', betaBp: 14000, noiseBp: 500 },
  { id: 'S-009', ticker: 'I', name: '日兴证券', betaBp: 13000, noiseBp: 480 },
  { id: 'S-010', ticker: 'J', name: '东京海上火灾', betaBp: 8000, noiseBp: 280 },
  { id: 'S-011', ticker: 'K', name: '日本制铁', betaBp: 7500, noiseBp: 320 },
  { id: 'S-012', ticker: 'L', name: '松下电器', betaBp: 8500, noiseBp: 350 },
];

function baseIndexG(t) {
  if (t <= 24) return 110;
  if (t <= 60) return 230 + (t - 25) * 5;
  if (t === 61) return -1800;
  if (t === 62) return -1400;
  if (t === 63) return -800;
  return -500;
}

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const indexCloses = [];
let index = 10000;
for (let t = 1; t <= TURNS; t++) {
  index = Math.round(index * (10000 + baseIndexG(t)) / 10000);
  indexCloses.push(index);
}

const stocks = STOCKS.map((stock, stockIndex) => {
  const rng = mulberry32(0x5eed1985 + stockIndex * 7919);
  const initialPriceYen = stock.betaBp * 100; // old 万元 price × 10000
  // Fifty initial ticks keeps each asset's frozen ladder compact enough for a
  // browser state while preserving cent-level (old 万元) price granularity.
  const tickSizeYen = initialPriceYen / 50;
  let price = initialPriceYen;
  const closes = [];
  for (let t = 1; t <= TURNS; t++) {
    const common = Math.round(baseIndexG(t) * stock.betaBp / 10000);
    const noise = Math.floor(rng() * (stock.noiseBp * 2 + 1)) - stock.noiseBp;
    const raw = price * (10000 + common + noise) / 10000;
    price = Math.max(tickSizeYen, Math.round(raw / tickSizeYen) * tickSizeYen);
    closes.push(price);
  }
  return {
    id: stock.id,
    ticker: stock.ticker,
    name: stock.name,
    initialPriceYen,
    tickSizeYen,
    referenceClosesYen: closes,
  };
});

const lines = [];
lines.push('/*');
lines.push(' * GENERATED FILE — do not edit by hand.');
lines.push(' * Source: scripts/generate-legacy72-reference.mjs');
lines.push(' * Frozen synthetic reference world line, 72 monthly closes, asset-specific ticks.');
lines.push(' * NOT real market history; NOT the old prototype exact RNG/heat trajectory.');
lines.push(' */');
lines.push('');
lines.push(`export const LEGACY72_TURNS = ${TURNS} as const;`);
lines.push(`export const LEGACY72_SOURCE_INDEX_CLOSES = [${indexCloses.join(', ')}] as const;`);
lines.push('');
lines.push('export const LEGACY72_STOCK_REFERENCES = [');
for (const stock of stocks) {
  lines.push('  {');
  lines.push(`    id: '${stock.id}', ticker: '${stock.ticker}', name: '${stock.name}',`);
  lines.push(`    initialPriceYen: ${stock.initialPriceYen}, tickSizeYen: ${stock.tickSizeYen},`);
  lines.push('    referenceClosesYen: [');
  for (let i = 0; i < stock.referenceClosesYen.length; i += 12) {
    lines.push(`      ${stock.referenceClosesYen.slice(i, i + 12).join(', ')},`);
  }
  lines.push('    ],');
  lines.push('  },');
}
lines.push('] as const;');
lines.push('');
mkdirSync(dirname(outfile), { recursive: true });
writeFileSync(outfile, lines.join('\n'), 'utf8');
console.log(`Wrote ${outfile}`);
console.log('Initial stock prices (yen):', stocks.map((s) => `${s.id}=${s.initialPriceYen}`).join(', '));
console.log('First/last closes S-001:', stocks[0].referenceClosesYen[0], stocks[0].referenceClosesYen.at(-1));
console.log('Peak S-001:', Math.max(...stocks[0].referenceClosesYen));
