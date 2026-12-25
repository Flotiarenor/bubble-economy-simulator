// Deterministic offline builder for read-only macro/commodity/FX overview display data.
// Reads ONLY from committed normalized CSVs under data/curated/ (1984-12..1990-12)
// and emits js/overviewMacroData.js for direct file:// and Vite browser loading.
// Never mutates engine state and is strictly presentation-only (except as historical reference).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CURATED = join(ROOT, 'data', 'curated');
const OUT = join(ROOT, 'js', 'overviewMacroData.js');

// 1984-12 (index 0: prologue/open anchor) + 1985-01..1990-12 (indices 1..72: 72 game months).
const MONTHS = ['1984-12'];
for (let y = 1985; y <= 1990; y += 1) {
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

// 1. Commodities: indices_monthly.csv (total index) + prices_monthly.csv
const commodityTargets = [
  { key: 'CMD-OIL', id: 'crude_oil_average', code: 'OIL', name: '国际原油均价', sector: '能源', category: '大宗商品（只读展示）', unit: '美元/桶', digits: 2 },
  { key: 'CMD-GOLD', id: 'gold', code: 'XAU', name: '现货黄金', sector: '贵金属', category: '大宗商品（只读展示）', unit: '美元/盎司', digits: 2 },
  { key: 'CMD-SILVER', id: 'silver', code: 'XAG', name: '现货白银', sector: '贵金属', category: '大宗商品（只读展示）', unit: '美元/盎司', digits: 2 },
  { key: 'CMD-COPPER', id: 'copper', code: 'HG', name: '精炼铜', sector: '基本金属', category: '大宗商品（只读展示）', unit: '美元/吨', digits: 2 },
  { key: 'CMD-ALUM', id: 'aluminum', code: 'ALI', name: '电解铝', sector: '基本金属', category: '大宗商品（只读展示）', unit: '美元/吨', digits: 2 },
  { key: 'CMD-LNG', id: 'liquefied_natural_gas_japan', code: 'LNG-JP', name: '日本液化天然气', sector: '能源', category: '大宗商品（只读展示）', unit: '美元/百万英热', digits: 2 },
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
    const id = cols[idIdx];
    const bucket = commodityById.get(id);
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
    const cols = line.split(',');
    const ym = cols[dateIdx]?.slice(0, 7);
    if (!ym || !MONTH_SET.has(ym)) continue;
    const val = Number(cols[totalIdx]);
    if (Number.isFinite(val)) cmdTotalIndex.set(ym, round2(val));
  }
}

// 2. Macro observations: EXJPUS (USD/JPY), INTDSRJPM193N (BOJ discount rate), JPNCPALTT01IXNBM (Japan CPI)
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

// 3. JGB daily yield curve: take last available trading day of each month for 9Y (full 1984-1990 coverage) and 2Y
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
  // Commodities tab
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
  // FX tab
  {
    key: 'FX-USDJPY',
    group: 'fx',
    kind: 'fx',
    code: 'USD/JPY',
    ticker: 'USDJPY',
    name: '美元 / 日元',
    sector: '主要外汇',
    category: '即期月均汇率（只读）',
    sectorTone: 'commerce',
    unit: '日元/美元',
    source: 'FRED EXJPUS (curated)',
    values: usdJpySeries,
  },
  {
    key: 'FX-JPY100',
    group: 'fx',
    kind: 'fx',
    code: '100JPY/USD',
    ticker: 'JPYUSD',
    name: '百日元兑美元',
    sector: '主要外汇',
    category: '日元购买力视角（只读）',
    sectorTone: 'commerce',
    unit: '美元/百日元',
    source: 'Derived from FRED EXJPUS',
    values: jpy100Series,
  },
  // Credit / Macro Rates tab (historical benchmarks; CR-POLICY is computed live from engine state)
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

const payload = {
  version: 'macro-pack-v1',
  months: MONTHS,
  series: seriesDefs,
};

const js = [
  '/* Generated from data/curated/ by scripts/build-overview-macro-pack.mjs. Do not edit by hand. */',
  '(function (G) {',
  "  'use strict';",
  '  G.overviewMacroData = ' + JSON.stringify(payload) + ';',
  '})(window.Game = window.Game || {});',
  '',
].join('\n');

writeFileSync(OUT, js, 'utf8');
console.log(`Wrote ${OUT} (${Buffer.byteLength(js, 'utf8')} bytes, ${seriesDefs.length} series, ${MONTHS.length} months)`);
