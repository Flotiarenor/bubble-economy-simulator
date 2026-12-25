// Deterministic offline generator for src/engine/multi/data/realJapan72Reference.ts.
// Extracts 1984-12..1990-12 monthly closing prices (`close`, nominal/historical, NOT adj_close)
// for all 24 curated Japanese equities and BOJ official discount rates (INTDSRJPM193N).
// 7211 (Mitsubishi Motors) lists mid-game at turnIndex 47 (1988-12).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CURATED = join(ROOT, 'data', 'curated');
const OUT = join(ROOT, 'src', 'engine', 'multi', 'data', 'realJapan72Reference.ts');

const SECTORS = {
  '1801': '建筑',
  '1802': '建筑',
  '1812': '建筑',
  '5401': '钢铁',
  '6501': '电机',
  '6503': '电机',
  '6701': '电子通信',
  '6752': '消费电子',
  '6758': '消费电子',
  '7011': '重工',
  '7201': '汽车',
  '7203': '汽车',
  '7211': '汽车',
  '7267': '汽车',
  '7751': '精密仪器',
  '8001': '综合商社',
  '8031': '综合商社',
  '8058': '综合商社',
  '8604': '证券',
  '8802': '房地产',
  '8830': '房地产',
  '9501': '电力',
  '9502': '电力',
  '9503': '电力',
};

// 1984-12 (opening anchor) + 72 monthly closes (1985-01..1990-12)
const GAME_MONTHS = [];
for (let y = 1985; y <= 1990; y += 1) {
  for (let m = 1; m <= 12; m += 1) {
    GAME_MONTHS.push(`${y}-${String(m).padStart(2, '0')}`);
  }
}

function chooseTickYen(maxPrice) {
  // Keep maxPrice / tickSizeYen well below engine grid cap while preserving price fidelity.
  if (maxPrice <= 500) return 2;
  if (maxPrice <= 1500) return 5;
  if (maxPrice <= 3500) return 10;
  if (maxPrice <= 7000) return 20;
  if (maxPrice <= 12000) return 50;
  return 100;
}

function alignToTick(price, tick) {
  return Math.max(tick, Math.round(price / tick) * tick);
}

// 1. Read curated assets & daily closes (column 5 = close, NOT adj_close)
const assetLines = readFileSync(join(CURATED, 'equities', 'assets.csv'), 'utf8').trim().split(/\r?\n/).slice(1);
const assetDefs = assetLines.map((line) => {
  const cols = line.split(',');
  return { id: cols[0], ticker: cols[1], name: cols[2], nameEn: cols[3] };
});

const ohlcvLines = readFileSync(join(CURATED, 'equities', 'ohlcv_daily.csv'), 'utf8').trim().split(/\r?\n/).slice(1);
const monthCloseByAsset = new Map();
for (const line of ohlcvLines) {
  const cols = line.split(',');
  const date = cols[0];
  const ym = date.slice(0, 7);
  if (ym < '1984-12' || ym > '1990-12') continue;
  const id = cols[1];
  const close = Number(cols[5]);
  if (!Number.isFinite(close) || close <= 0) continue;
  if (!monthCloseByAsset.has(id)) monthCloseByAsset.set(id, new Map());
  // Rows are sorted ascending by date, so overwriting yields the last trading day's close of that month.
  monthCloseByAsset.get(id).set(ym, close);
}

// Distribute 10,000 bp evenly across 24 assets: 16 * 417 + 8 * 416 = 10000
const stockEntries = assetDefs.map((def, idx) => {
  const mMap = monthCloseByAsset.get(def.id);
  if (!mMap) throw new Error(`Missing OHLCV data for ${def.id}`);
  const firstMonth = [...mMap.keys()].sort()[0];
  const ipoTurnIndex = firstMonth === '1984-12' ? 0 : GAME_MONTHS.indexOf(firstMonth);
  if (ipoTurnIndex < 0) throw new Error(`Cannot determine ipoTurnIndex for ${def.id} (firstMonth=${firstMonth})`);

  const allRawValues = [...mMap.values()];
  const tickSizeYen = chooseTickYen(Math.max(...allRawValues));

  const rawInitial = ipoTurnIndex === 0 ? mMap.get('1984-12') : mMap.get(firstMonth);
  if (rawInitial == null) throw new Error(`Missing initial price for ${def.id}`);
  const initialReferencePriceYen = alignToTick(rawInitial, tickSizeYen);

  const referenceClosesYen = [];
  let lastPrice = initialReferencePriceYen;
  for (let t = 0; t < GAME_MONTHS.length; t += 1) {
    if (t < ipoTurnIndex) {
      // Pre-IPO slots stay at IPO price for schema alignment; engine ignores them until ipoTurnIndex.
      referenceClosesYen.push(initialReferencePriceYen);
    } else {
      const ym = GAME_MONTHS[t];
      const raw = mMap.get(ym);
      const aligned = raw != null ? alignToTick(raw, tickSizeYen) : lastPrice;
      referenceClosesYen.push(aligned);
      lastPrice = aligned;
    }
  }

  return {
    id: def.id,
    ticker: def.ticker,
    name: def.name,
    sector: SECTORS[def.id] || '上市企业',
    ipoTurnIndex,
    tickSizeYen,
    initialReferencePriceYen,
    indexWeightBp: idx < 16 ? 417 : 416,
    referenceClosesYen,
  };
});

// 2. Read BOJ official discount rate (INTDSRJPM193N) for 1985-01..1990-12
const obsLines = readFileSync(join(CURATED, 'macro', 'observations.csv'), 'utf8').trim().split(/\r?\n/).slice(1);
const bojMap = new Map();
for (const line of obsLines) {
  const [date, seriesId, rawVal] = line.split(',');
  if (seriesId !== 'INTDSRJPM193N') continue;
  const ym = date.slice(0, 7);
  if (ym < '1985-01' || ym > '1990-12') continue;
  bojMap.set(ym, Math.round(Number(rawVal) * 100));
}
const bojDiscountRateBp = GAME_MONTHS.map((ym) => {
  const v = bojMap.get(ym);
  if (v == null) throw new Error(`Missing BOJ discount rate for ${ym}`);
  return v;
});

const outText = [
  '/* Generated from data/curated/ by scripts/generate-real-japan72-reference.mjs. Do not edit by hand. */',
  '',
  'export interface RealJapanStockReference {',
  '  readonly id: string;',
  '  readonly ticker: string;',
  '  readonly name: string;',
  '  readonly sector: string;',
  '  readonly ipoTurnIndex: number;',
  '  readonly tickSizeYen: number;',
  '  readonly initialReferencePriceYen: number;',
  '  readonly indexWeightBp: number;',
  '  readonly referenceClosesYen: readonly number[];',
  '}',
  '',
  `export const REAL_JAPAN72_TURNS = ${GAME_MONTHS.length} as const;`,
  '',
  '/** Official BOJ discount rate (annual bp, 1985-01..1990-12) from FRED INTDSRJPM193N. */',
  `export const REAL_JAPAN72_BOJ_DISCOUNT_BP: readonly number[] = ${JSON.stringify(bojDiscountRateBp)};`,
  '',
  '/** 24 curated Japanese equities (nominal `close` prices aligned to tickSizeYen; 7211 lists at turn 47 / 1988-12). */',
  `export const REAL_JAPAN72_STOCK_REFERENCES: readonly RealJapanStockReference[] = ${JSON.stringify(stockEntries, null, 2)};`,
  '',
].join('\n');

writeFileSync(OUT, outText, 'utf8');
console.log(`Wrote ${OUT} (${stockEntries.length} stocks, ${bojDiscountRateBp.length} BOJ months, 7211 IPO turn=${stockEntries.find((s) => s.id === '7211').ipoTurnIndex})`);
