// Deterministic offline builder for read-only overview historical display data.
// Reads ONLY from committed normalized CSVs under data/curated/ and emits:
//   1. js/overviewMacroData.js   (1983-12..1990-12 monthly commodities/FX/BOJ/JGB/CPI; includes full 1984 prologue)
//   2. js/overviewHistoryData.js (1984-01..1990-12 compact daily OHLCV for 24 curated Japanese equities)
// Both files are classic scripts for direct file:// and Vite loading, strictly presentation-only.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CURATED = join(ROOT, 'data', 'curated');
const MACRO_OUT = join(ROOT, 'js', 'overviewMacroData.js');
const EQUITY_OUT = join(ROOT, 'js', 'overviewHistoryData.js');

// 1983-12 (index 0: open anchor for 1984-01) + 1984-01..1984-12 (12 prologue months) + 1985-01..1990-12 (72 game months)
const PROLOGUE_MONTHS = 12;
const MONTHS = ['1983-12'];
for (let y = 1984; y <= 1990; y += 1) {
  for (let m = 1; m <= 12; m += 1) {
    MONTHS.push(`${y}-${String(m).padStart(2, '0')}`);
  }
}
const MONTH_SET = new Set(MONTHS);

function parseCsvLine(line) {
  const out = [];
  let value = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') { value += '"'; i += 1; }
      else quoted = !quoted;
    } else if (ch === ',' && !quoted) {
      out.push(value); value = '';
    } else {
      value += ch;
    }
  }
  out.push(value);
  return out;
}

function parseCsvLines(relPath) {
  const text = readFileSync(join(CURATED, relPath), 'utf8').replace(/^\uFEFF/, '').trim();
  const lines = text.split(/\r?\n/);
  const headers = parseCsvLine(lines[0]);
  return { headers, lines: lines.slice(1) };
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

function round3(n) {
  return Math.round(n * 1000) / 1000;
}

// ---------------------------------------------------------------------------
// Part 1: Macro, Commodities, FX (1983-12..1990-12 monthly)
// ---------------------------------------------------------------------------
const commodityTargets = [
  { key: 'CMD-COPPER', id: 'copper', code: 'CU-WB', name: '精炼铜（现货）', sector: '基本金属', category: '世界银行月度现货（只读）', unit: '美元/吨' },
  { key: 'CMD-ALUM', id: 'aluminum', code: 'ALI', name: '电解铝（现货）', sector: '基本金属', category: '世界银行月度现货（只读）', unit: '美元/吨' },
  { key: 'CMD-LNG', id: 'liquefied_natural_gas_japan', code: 'LNG-JP', name: '日本液化天然气', sector: '能源', category: '世界银行月度现货（只读）', unit: '美元/百万英热' },
];

const commodityById = new Map(commodityTargets.map((item) => [item.id, new Map()]));
{
  const { headers, lines } = parseCsvLines('commodities/prices_monthly.csv');
  const dateIdx = headers.indexOf('date');
  const idIdx = headers.indexOf('commodity_id');
  const priceIdx = headers.indexOf('price');
  for (const line of lines) {
    const cols = parseCsvLine(line);
    const ym = cols[dateIdx]?.slice(0, 7);
    if (!ym || !MONTH_SET.has(ym)) continue;
    const bucket = commodityById.get(cols[idIdx]);
    if (!bucket) continue;
    const val = Number(cols[priceIdx]);
    if (Number.isFinite(val)) bucket.set(ym, round2(val));
  }
}

const cmdTotalIndex = new Map();
{
  const { headers, lines } = parseCsvLines('commodities/indices_monthly.csv');
  const dateIdx = headers.indexOf('date');
  const totalIdx = headers.indexOf('total');
  for (const line of lines) {
    const cols = parseCsvLine(line);
    const ym = cols[dateIdx]?.slice(0, 7);
    if (!ym || !MONTH_SET.has(ym)) continue;
    const val = Number(cols[totalIdx]);
    if (Number.isFinite(val)) cmdTotalIndex.set(ym, round2(val));
  }
}

const macroMaps = {
  EXJPUS: new Map(),
  INTDSRJPM193N: new Map(),
  JPNCPALTT01IXNBM: new Map(),
};
{
  const { lines } = parseCsvLines('macro/observations.csv');
  for (const line of lines) {
    const [date, seriesId, rawVal] = line.split(',');
    const bucket = macroMaps[seriesId];
    if (!bucket) continue;
    const ym = date.slice(0, 7);
    if (!MONTH_SET.has(ym)) continue;
    const val = Number(rawVal);
    if (Number.isFinite(val)) bucket.set(ym, round2(val));
  }
}

const jgb9y = new Map();
const jgb2y = new Map();
{
  const { lines } = parseCsvLines('macro/jgb_yield_curve_daily.csv');
  for (const line of lines) {
    const [date, tenor, rawVal] = line.split(',');
    const ym = date.slice(0, 7);
    if (!MONTH_SET.has(ym)) continue;
    const val = Number(rawVal);
    if (!Number.isFinite(val)) continue;
    if (tenor === '9') jgb9y.set(ym, round3(val));
    else if (tenor === '2') jgb2y.set(ym, round3(val));
  }
}

function materialize(map, label) {
  const arr = [];
  let last = null;
  for (const ym of MONTHS) {
    const v = map.get(ym);
    if (v != null) {
      last = v;
      arr.push(v);
    } else if (last != null) {
      arr.push(last);
    } else {
      throw new Error(`Missing initial month ${ym} for ${label}`);
    }
  }
  return arr;
}

const usdJpySeries = materialize(macroMaps.EXJPUS, 'EXJPUS');
const jpy100Series = usdJpySeries.map((rate) => round3(100 / rate));

const seriesDefs = [
  {
    key: 'CMD-IDX',
    group: 'commodities',
    kind: 'commodity',
    code: 'CMDTY',
    ticker: 'CMDTY',
    name: '大宗商品综合指数',
    sector: '综合大宗',
    category: '世界银行月度指数（只读）',
    sectorTone: 'industry',
    unit: '点 (2010=100)',
    source: 'World Bank Pink Sheet (curated)',
    values: materialize(cmdTotalIndex, 'CMD-IDX'),
  },
  ...commodityTargets.map((item) => ({
    key: item.key,
    group: 'commodities',
    kind: 'commodity',
    code: item.code,
    ticker: item.code,
    name: item.name,
    sector: item.sector,
    category: item.category,
    sectorTone: 'industry',
    unit: item.unit,
    source: 'World Bank Pink Sheet (curated)',
    values: materialize(commodityById.get(item.id), item.key),
  })),
  {
    key: 'CR-BOJ',
    group: 'credit',
    kind: 'credit',
    code: 'BOJ-DR',
    ticker: 'BOJ',
    name: '日本央行贴现率',
    sector: '央行政策',
    category: '官方贴现率（真实历史）',
    sectorTone: 'finance',
    unit: '% 年化',
    source: 'FRED INTDSRJPM193N (curated)',
    values: materialize(macroMaps.INTDSRJPM193N, 'CR-BOJ'),
  },
  {
    key: 'CR-JGB9Y',
    group: 'credit',
    kind: 'credit',
    code: 'JGB-9Y',
    ticker: 'JGB9Y',
    name: '日本9年期国债收益率',
    sector: '国债利率',
    category: '长期基准收益率（真实历史）',
    sectorTone: 'finance',
    unit: '% 年化',
    source: 'MOF Japan JGB Yield Curve (curated, 9Y full 1984-1990 coverage)',
    values: materialize(jgb9y, 'CR-JGB9Y'),
  },
  {
    key: 'CR-JGB2Y',
    group: 'credit',
    kind: 'credit',
    code: 'JGB-2Y',
    ticker: 'JGB2Y',
    name: '日本2年期国债收益率',
    sector: '国债利率',
    category: '短期基准收益率（真实历史）',
    sectorTone: 'finance',
    unit: '% 年化',
    source: 'MOF Japan JGB Yield Curve (curated)',
    values: materialize(jgb2y, 'CR-JGB2Y'),
  },
  {
    key: 'CR-CPI',
    group: 'credit',
    kind: 'credit',
    code: 'JP-CPI',
    ticker: 'CPI',
    name: '日本消费者物价指数',
    sector: '宏观通胀',
    category: '月度物价指数（真实历史）',
    sectorTone: 'finance',
    unit: '点 (2015=100)',
    source: 'FRED JPNCPALTT01IXNBM (curated)',
    values: materialize(macroMaps.JPNCPALTT01IXNBM, 'CR-CPI'),
  },
];

const macroPayload = {
  version: 'macro-pack-v2',
  prologueMonths: PROLOGUE_MONTHS,
  months: MONTHS,
  series: seriesDefs,
};

const macroJs = [
  '/* Generated from data/curated/ by scripts/build-overview-macro-pack.mjs. Do not edit by hand. */',
  '(function (G) {',
  "  'use strict';",
  '  G.overviewMacroData = ' + JSON.stringify(macroPayload) + ';',
  '})(window.Game = window.Game || {});',
  '',
].join('\n');

writeFileSync(MACRO_OUT, macroJs, 'utf8');

// ---------------------------------------------------------------------------
// Part 2: Real 24 Equities Daily OHLCV (1984-01-04..1990-12-30, nominal close)
// Compact representation: shared sorted dates[] + per-asset flat tuples [dateIdx, o, h, l, c, v]
// ---------------------------------------------------------------------------
const dateIndexMap = new Map();
const dates = [];
const perAsset = {};
{
  const { lines } = parseCsvLines('equities/ohlcv_daily.csv');
  const rawRows = [];
  for (const line of lines) {
    const cols = line.split(',');
    const date = cols[0];
    if (date < '1984-01-01' || date > '1990-12-31') continue;
    rawRows.push(cols);
    if (!dateIndexMap.has(date)) {
      dateIndexMap.set(date, 0);
      dates.push(date);
    }
  }
  dates.sort();
  for (let i = 0; i < dates.length; i += 1) {
    dateIndexMap.set(dates[i], i);
  }
  for (const cols of rawRows) {
    const dateIdx = dateIndexMap.get(cols[0]);
    const id = cols[1];
    const open = round2(Number(cols[2]));
    const high = round2(Number(cols[3]));
    const low = round2(Number(cols[4]));
    const close = round2(Number(cols[5]));
    const volume = Math.max(0, Math.round(Number(cols[7]) || 0));
    if (!perAsset[id]) perAsset[id] = [];
    perAsset[id].push([dateIdx, open, high, low, close, volume]);
  }
  for (const id of Object.keys(perAsset)) {
    perAsset[id].sort((a, b) => a[0] - b[0]);
  }
}

// Also bundle real historical NIKKEI225 daily closes (1984-01..1990-12) from curated macro observations.
const nikkei225 = [];
{
  const { lines } = parseCsvLines('macro/observations.csv');
  const rawNikkei = [];
  for (const line of lines) {
    const [date, seriesId, rawVal] = line.split(',');
    if (seriesId !== 'NIKKEI225') continue;
    if (date < '1984-01-01' || date > '1990-12-31') continue;
    const val = round2(Number(rawVal));
    if (!Number.isFinite(val) || val <= 0) continue;
    rawNikkei.push([date, val]);
  }
  rawNikkei.sort((a, b) => a[0].localeCompare(b[0]));
  for (const [date, val] of rawNikkei) {
    nikkei225.push([date, val]);
  }
}

// Also bundle real historical futures & FX daily OHLCV (1984-01..1990-12) from curated CSVs.
const dailyMacroMeta = [];
const dailyMacroSeries = {};
{
  const futAssets = parseCsvLines('futures/assets.csv').lines.map((l) => parseCsvLine(l));
  const futRows = parseCsvLines('futures/ohlcv_daily.csv').lines.map((l) => l.split(','));
  const byFut = new Map();
  for (const r of futRows) {
    const [d, id, o, h, l, c, v] = r;
    if (d < '1984-01-01' || d > '1990-12-31') continue;
    if (!byFut.has(id)) byFut.set(id, []);
    const vol = v ? Math.max(0, Math.round(Number(v))) : 0;
    byFut.get(id).push([d, Number(o), Number(h), Number(l), Number(c), vol]);
  }
  for (const a of futAssets) {
    const [id, name, , sector, unit, , dateMin] = a;
    const key = `FUT-${id}`;
    const rows = (byFut.get(id) || []).sort((x, y) => x[0].localeCompare(y[0]));
    if (!rows.length) continue;
    dailyMacroMeta.push({
      key,
      group: 'commodities',
      kind: 'commodity',
      code: id,
      ticker: id,
      name,
      sector,
      category: '国际期货日线（只读）',
      sectorTone: 'industry',
      unit,
      startYm: dateMin.slice(0, 7),
    });
    dailyMacroSeries[key] = rows;
  }

  const fxPairs = parseCsvLines('fx/pairs.csv').lines.map((l) => parseCsvLine(l));
  const fxRows = parseCsvLines('fx/ohlcv_daily.csv').lines.map((l) => l.split(','));
  const byFx = new Map();
  for (const r of fxRows) {
    const [d, id, o, h, l, c] = r;
    if (d < '1984-01-01' || d > '1990-12-31') continue;
    if (!byFx.has(id)) byFx.set(id, []);
    byFx.get(id).push([d, Number(o), Number(h), Number(l), Number(c), 0]);
  }
  for (const p of fxPairs) {
    const [id, code, name, unit, , dateMin] = p;
    const key = `FX-${id}`;
    const rows = (byFx.get(id) || []).sort((x, y) => x[0].localeCompare(y[0]));
    if (!rows.length) continue;
    dailyMacroMeta.push({
      key,
      group: 'fx',
      kind: 'fx',
      code,
      ticker: id,
      name,
      sector: '主要外汇',
      category: '外汇即期日线（只读）',
      sectorTone: 'commerce',
      unit,
      startYm: dateMin.slice(0, 7),
    });
    dailyMacroSeries[key] = rows;
  }
}

const equityPayload = {
  version: 'equity-history-v3',
  dates,
  equities: perAsset,
  nikkei225,
  dailyMacroMeta,
  dailyMacroSeries,
};

const equityJs = [
  '/* Generated from data/curated/equities/ohlcv_daily.csv by scripts/build-overview-macro-pack.mjs. Do not edit by hand. */',
  '(function (G) {',
  "  'use strict';",
  '  G.overviewHistoryData = ' + JSON.stringify(equityPayload) + ';',
  '})(window.Game = window.Game || {});',
  '',
].join('\n');

writeFileSync(EQUITY_OUT, equityJs, 'utf8');

console.log(`Wrote ${MACRO_OUT} (${Buffer.byteLength(macroJs, 'utf8')} bytes, ${seriesDefs.length} macro series, ${MONTHS.length} months)`);
console.log(`Wrote ${EQUITY_OUT} (${Buffer.byteLength(equityJs, 'utf8')} bytes, ${Object.keys(perAsset).length} equities, ${dates.length} trading days)`);
