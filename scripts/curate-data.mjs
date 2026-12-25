// Build deterministic, canonical CSV files from the local res/ downloads.
// Raw data stays untouched and ignored by Git; normalized outputs under
// data/curated/ are committed in this private repository for reproducibility.
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const RAW = join(ROOT, 'res');
const RAW_PROCESSED = join(RAW, '已处理');
const OUT = join(ROOT, 'data', 'curated');
const MANIFEST = join(ROOT, 'data', 'manifest.json');
const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');

function resolveRawFile(fileName) {
  const direct = join(RAW, fileName);
  if (existsSync(direct) && statSync(direct).isFile()) {
    return { absPath: direct, relPath: `res/${fileName}` };
  }
  const processed = join(RAW_PROCESSED, fileName);
  if (existsSync(processed) && statSync(processed).isFile()) {
    return { absPath: processed, relPath: `res/已处理/${fileName}` };
  }
  throw new Error(`Raw source file not found in res/ or res/已处理/: ${fileName}`);
}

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
    } else value += ch;
  }
  out.push(value);
  return out;
}

function parseCsv(text) {
  const clean = text.replace(/^\uFEFF/, '');
  return clean.split(/\r?\n/).filter((line) => line.length > 0).map(parseCsvLine);
}

function escapeCell(value) {
  if (value == null) return '';
  const text = String(value);
  return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

function writeCsv(relativePath, columns, rows, dateIndex = 0) {
  const target = join(OUT, relativePath);
  mkdirSync(dirname(target), { recursive: true });
  const lines = [columns.map(escapeCell).join(',')];
  for (const row of rows) {
    if (row.length !== columns.length) throw new Error(`${relativePath}: row width ${row.length} !== ${columns.length}`);
    lines.push(row.map(escapeCell).join(','));
  }
  const buffer = Buffer.from(lines.join('\n') + '\n', 'utf8');
  writeFileSync(target, buffer);
  const dates = dateIndex >= 0 ? rows.map((row) => row[dateIndex]).filter(Boolean).sort() : [];
  outputs.push({
    path: relativePath.replace(/\\/g, '/'),
    bytes: buffer.length,
    sha256: sha256(buffer),
    rows: rows.length,
    columns,
    date_min: dates[0] || null,
    date_max: dates[dates.length - 1] || null,
  });
}

function numberCell(raw) {
  if (raw == null) return null;
  const text = String(raw).trim().replace(/,/g, '');
  if (text === '' || text === '-' || text === '--' || text === '.') return null;
  const value = Number(text.replace(/%$/, ''));
  return Number.isFinite(value) ? value : null;
}

function isoDate(raw) {
  const match = /^(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})$/.exec(String(raw).trim());
  if (!match) throw new Error(`Unrecognized date: ${raw}`);
  const [, y, m, d] = match;
  const month = Number(m), day = Number(d);
  if (month < 1 || month > 12 || day < 1 || day > 31) throw new Error(`Invalid date: ${raw}`);
  return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
}

function parseVolume(raw) {
  const match = /^([\d,.]+)\s*([KMB]?)$/i.exec(String(raw).trim());
  if (!match) throw new Error(`Unrecognized volume: ${raw}`);
  const multiplier = { '': 1, K: 1e3, M: 1e6, B: 1e9 }[match[2].toUpperCase()];
  const value = Number(match[1].replace(/,/g, '')) * multiplier;
  if (!Number.isFinite(value)) throw new Error(`Invalid volume: ${raw}`);
  return Math.round(value);
}

const outputs = [];
const rawInventory = [];

// ---------------------------------------------------------------------------
// Equities. Numeric-prefixed files are authoritative; the three Chinese-only
// Mitsubishi files are mapped by their well-known TSE codes. One extra Chinese
// file is a byte-identical alias of 8802, not another company.
// ---------------------------------------------------------------------------
const STOCKS = [
  { assetId: '1801', name: '大成建设', nameEn: 'Taisei Corp.', file: '1801历史数据.csv' },
  { assetId: '1802', name: '大林组', nameEn: 'Obayashi Corp.', file: '1802历史数据.csv' },
  { assetId: '1812', name: '鹿岛建设', nameEn: 'Kajima Corp.', file: '1812历史数据.csv' },
  { assetId: '5401', name: '新日本制铁', nameEn: 'Nippon Steel', file: '5401历史数据.csv' },
  { assetId: '6501', name: '日立制作所', nameEn: 'Hitachi', file: '6501历史数据.csv' },
  { assetId: '6503', name: '三菱电机', nameEn: 'Mitsubishi Electric', file: '三菱电机.csv' },
  { assetId: '6701', name: '日本电气', nameEn: 'NEC Corp.', file: '6701历史数据.csv' },
  { assetId: '6752', name: '松下电器', nameEn: 'Panasonic', file: '6752历史数据.csv' },
  { assetId: '6758', name: '索尼', nameEn: 'Sony', file: '6758历史数据.csv' },
  { assetId: '7011', name: '三菱重工', nameEn: 'Mitsubishi Heavy Industries', file: '三菱重工.csv' },
  { assetId: '7201', name: '日产汽车', nameEn: 'Nissan Motor', file: '7201历史数据.csv' },
  { assetId: '7203', name: '丰田汽车', nameEn: 'Toyota Motor', file: '7203历史数据.csv' },
  { assetId: '7211', name: '三菱汽车', nameEn: 'Mitsubishi Motors', file: '三菱汽车.csv' },
  { assetId: '7267', name: '本田技研', nameEn: 'Honda Motor', file: '7267历史数据.csv' },
  { assetId: '7751', name: '佳能', nameEn: 'Canon', file: '7751历史数据.csv' },
  { assetId: '8001', name: '伊藤忠商事', nameEn: 'Itochu', file: '8001历史数据.csv' },
  { assetId: '8031', name: '三井物产', nameEn: 'Mitsui & Co.', file: '8031历史数据.csv' },
  { assetId: '8058', name: '三菱商事', nameEn: 'Mitsubishi Corp.', file: '8058历史数据.csv' },
  { assetId: '8604', name: '野村控股', nameEn: 'Nomura Holdings', file: '8604历史数据.csv' },
  { assetId: '8802', name: '三菱地所', nameEn: 'Mitsubishi Estate', file: '8802历史数据.csv' },
  { assetId: '8830', name: '住友不动产', nameEn: 'Sumitomo Realty', file: '8830历史数据.csv' },
  { assetId: '9501', name: '东京电力', nameEn: 'Tokyo Electric Power', file: '9501历史数据.csv' },
  { assetId: '9502', name: '中部电力', nameEn: 'Chubu Electric Power', file: '9502历史数据.csv' },
  { assetId: '9503', name: '关西电力', nameEn: 'Kansai Electric Power', file: '9503历史数据.csv' },
];
const STOCK_HEADERS = ['日期', '收盘', '调整后收盘', '开盘', '高', '低', '交易量', '涨跌幅'];
const equityRows = [];
const assetRows = [];
const equitySources = new Map();
const aliases = [];

for (const stock of STOCKS) {
  const resolved = resolveRawFile(stock.file);
  const buffer = readFileSync(resolved.absPath);
  const table = parseCsv(buffer.toString('utf8'));
  if (JSON.stringify(table[0]) !== JSON.stringify(STOCK_HEADERS)) throw new Error(`${stock.file}: unexpected stock header`);
  const rows = table.slice(1).map((cols) => {
    if (cols.length !== 8) throw new Error(`${stock.file}: expected 8 columns, got ${cols.length}`);
    const date = isoDate(cols[0]);
    const open = numberCell(cols[3]), high = numberCell(cols[4]), low = numberCell(cols[5]), close = numberCell(cols[1]);
    if (!(open > 0 && high > 0 && low > 0 && close > 0)) throw new Error(`${stock.file} ${date}: non-positive price`);
    if (high < Math.max(open, close) || low > Math.min(open, close)) throw new Error(`${stock.file} ${date}: invalid OHLC bounds`);
    const volume = parseVolume(cols[6]);
    if (volume < 0) throw new Error(`${stock.file} ${date}: negative volume`);
    return { date, open, high, low, close, volume, adjClose: numberCell(cols[2]), changePct: numberCell(cols[7]) };
  }).sort((a, b) => a.date.localeCompare(b.date));
  if (new Set(rows.map((r) => r.date)).size !== rows.length) throw new Error(`${stock.file}: duplicate dates`);
  if (rows.some((r) => r.adjClose == null || r.changePct == null)) throw new Error(`${stock.file}: missing required numeric cells`);
  equitySources.set(stock.file, { rows: rows.length, first: rows[0].date, last: rows[rows.length - 1].date, sha256: sha256(buffer) });
  assetRows.push([
    stock.assetId, stock.assetId, stock.name, stock.nameEn, 'JPY', stock.file,
    rows[0].date, rows[rows.length - 1].date, rows.length,
    /^\d{4}/.test(stock.file) ? 'verified_numeric_code_filename' : 'inferred_from_company_name',
  ]);
  for (const row of rows) {
    equityRows.push([row.date, stock.assetId, row.open, row.high, row.low, row.close, row.adjClose, row.volume, row.changePct]);
  }
  rawInventory.push([resolved.relPath, 'equities', 'daily_ohlcv', 'equities/ohlcv_daily.csv', 'used', `asset_id=${stock.assetId}`]);
}

const KNOWN_DUPLICATES = [
  { aliasFile: '三菱地产.csv', primaryFile: '8802历史数据.csv', assetId: '8802' },
  { aliasFile: '9502历史数据 (1).csv', primaryFile: '9502历史数据.csv', assetId: '9502' },
];
for (const dup of KNOWN_DUPLICATES) {
  const aliasResolved = resolveRawFile(dup.aliasFile);
  const primaryResolved = resolveRawFile(dup.primaryFile);
  const aliasBuffer = readFileSync(aliasResolved.absPath);
  const primaryBuffer = readFileSync(primaryResolved.absPath);
  if (sha256(aliasBuffer) !== sha256(primaryBuffer)) {
    throw new Error(`${dup.aliasFile} no longer equals ${dup.primaryFile}`);
  }
  aliases.push([dup.aliasFile, dup.assetId, 'byte_identical_duplicate', dup.primaryFile]);
  rawInventory.push([
    aliasResolved.relPath, 'equities', 'daily_ohlcv_alias', 'equities/ohlcv_daily.csv',
    'duplicate_alias', `asset_id=${dup.assetId}; identical SHA-256 to ${dup.primaryFile}`,
  ]);
}

writeCsv('equities/ohlcv_daily.csv',
  ['date', 'asset_id', 'open', 'high', 'low', 'close', 'adj_close', 'volume', 'change_pct'], equityRows, 0);
writeCsv('equities/assets.csv',
  ['asset_id', 'ticker', 'name', 'name_en', 'currency', 'source_file', 'date_min', 'date_max', 'trading_days', 'id_basis'], assetRows, -1);
writeCsv('equities/aliases.csv', ['source_file', 'canonical_asset_id', 'relation', 'canonical_source_file'], aliases, -1);

// ---------------------------------------------------------------------------
// FRED macro series: normalize to long observations plus explicit series metadata.
// ---------------------------------------------------------------------------
const FRED = [
  { id: 'EXJPUS', title: 'Japanese Yen to U.S. Dollar Spot Exchange Rate', frequency: 'monthly', unit: 'JPY per USD' },
  { id: 'INTDSRJPM193N', title: 'Interest Rates, Discount Rate for Japan', frequency: 'monthly', unit: 'percent per annum' },
  { id: 'JPNCPALTT01IXNBM', title: 'Consumer Price Index: All Items: Total for Japan', frequency: 'monthly', unit: 'index (2015=100)' },
  { id: 'JPNRGDPR', title: 'Real GDP at Constant National Prices for Japan', frequency: 'annual', unit: 'millions of constant 2017 USD (as published)' },
  { id: 'LRUNTTTTJPM156S', title: 'Unemployment Rate: Japan', frequency: 'monthly', unit: 'percent' },
  { id: 'MYAGM2JPM189S', title: 'M2 for Japan', frequency: 'monthly', unit: 'JPY (nominal stock, as published)' },
  { id: 'NIKKEI225', title: 'Nikkei Stock Average, Nikkei 225', frequency: 'daily', unit: 'index points' },
  { id: 'QJPN628BIS', title: 'Real Residential Property Prices for Japan', frequency: 'quarterly', unit: 'index (2010=100)' },
];
const macroRows = [];
const macroSeriesRows = [];
for (const series of FRED) {
  const file = `${series.id}.csv`;
  const resolved = resolveRawFile(file);
  const buffer = readFileSync(resolved.absPath);
  const table = parseCsv(buffer.toString('utf8'));
  if (table[0].length !== 2 || table[0][0] !== 'observation_date' || table[0][1] !== series.id) {
    throw new Error(`${file}: unexpected FRED header`);
  }
  let missing = 0;
  const rows = [];
  for (const cols of table.slice(1)) {
    const date = isoDate(cols[0]);
    const value = numberCell(cols[1]);
    if (value == null) { missing += 1; continue; }
    rows.push([date, series.id, value]);
  }
  rows.sort((a, b) => a[0].localeCompare(b[0]));
  if (new Set(rows.map((r) => r[0])).size !== rows.length) throw new Error(`${file}: duplicate dates`);
  macroRows.push(...rows);
  macroSeriesRows.push([series.id, series.title, series.frequency, series.unit, file,
    rows[0][0], rows[rows.length - 1][0], rows.length, missing]);
  rawInventory.push([resolved.relPath, 'macro', 'fred_series', 'macro/observations.csv;macro/series.csv', 'used', `series_id=${series.id}`]);
}
macroRows.sort((a, b) => a[1].localeCompare(b[1]) || a[0].localeCompare(b[0]));
writeCsv('macro/series.csv',
  ['series_id', 'title', 'frequency', 'unit', 'source_file', 'date_min', 'date_max', 'observations', 'missing_rows'],
  macroSeriesRows, -1);
writeCsv('macro/observations.csv', ['date', 'series_id', 'value'], macroRows, 0);

// ---------------------------------------------------------------------------
// Ministry of Finance Japan daily JGB yield curve, long form by tenor.
// ---------------------------------------------------------------------------
const jgbResolved = resolveRawFile('jgbcme_all.csv');
const jgbBuffer = readFileSync(jgbResolved.absPath);
const jgbLines = jgbBuffer.toString('utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
const jgbHeaderIndex = jgbLines.findIndex((line) => line.startsWith('Date,'));
if (jgbHeaderIndex < 0) throw new Error('jgbcme_all.csv: Date header not found');
const jgbHeader = jgbLines[jgbHeaderIndex].split(',');
const tenors = jgbHeader.slice(1).map((text) => Number(text.replace(/Y$/i, '')));
if (tenors.some((n) => !Number.isInteger(n)) || tenors.length !== 15) throw new Error('jgbcme_all.csv: unexpected tenor columns');
const jgbRows = [];
let jgbMissing = 0;
for (const line of jgbLines.slice(jgbHeaderIndex + 1)) {
  const cols = line.split(',');
  if (cols.length !== jgbHeader.length) throw new Error(`jgbcme_all.csv: bad column count ${cols.length}`);
  const date = isoDate(cols[0]);
  for (let i = 0; i < tenors.length; i += 1) {
    const value = numberCell(cols[i + 1]);
    if (value == null) { jgbMissing += 1; continue; }
    jgbRows.push([date, tenors[i], value]);
  }
}
writeCsv('macro/jgb_yield_curve_daily.csv', ['date', 'tenor_years', 'yield_pct'], jgbRows, 0);
rawInventory.push([jgbResolved.relPath, 'macro', 'jgb_daily_yield_curve', 'macro/jgb_yield_curve_daily.csv', 'used', `tenors=${tenors.join('|')}; missing_cells=${jgbMissing}`]);

// ---------------------------------------------------------------------------
// World Bank commodity tables, read from archive.zip via the system tar tool.
// ---------------------------------------------------------------------------
const zipResolved = resolveRawFile('archive.zip');
const zipBuffer = readFileSync(zipResolved.absPath);
const zipDir = mkdtempSync(join(tmpdir(), 'bubble-data-curation-'));
const archiveMembers = [];
const summary = {};
try {
  const tar = spawnSync('tar', ['-xf', zipResolved.absPath, '-C', zipDir], { encoding: 'utf8' });
  if (tar.status !== 0) throw new Error(`archive.zip extraction failed: ${tar.stderr || tar.error}`);
  for (const name of ['commodities.csv', 'indices_monthly.csv', 'prices_monthly.csv']) {
    const buffer = readFileSync(join(zipDir, name));
    archiveMembers.push({ name, bytes: buffer.length, sha256: sha256(buffer) });
  }

  // Catalog (latest summary snapshot; its own latest values are not used as historical prices).
  const catalogTable = parseCsv(readFileSync(join(zipDir, 'commodities.csv'), 'utf8'));
  const catalogHeader = catalogTable[0];
  const catalogTextCols = new Set(['commodity_id', 'commodity', 'group', 'unit', 'first_month', 'last_month', 'all_time_high_month']);
  const catalogBoolCols = new Set(['indonesia_major']);
  const catalogRows = catalogTable.slice(1).map((cols) => cols.map((raw, i) => {
    const col = catalogHeader[i];
    if (catalogTextCols.has(col)) return col.includes('month') ? isoDate(raw) : raw;
    if (catalogBoolCols.has(col)) return raw.toLowerCase() === 'true' ? 'true' : 'false';
    const value = numberCell(raw);
    return value == null ? '' : value;
  }));
  summary.catalogRows = catalogRows.length;
  writeCsv('commodities/catalog.csv', catalogHeader, catalogRows, -1);

  // Monthly indices; keep the source's index levels and the source-provided column meaning.
  const indicesTable = parseCsv(readFileSync(join(zipDir, 'indices_monthly.csv'), 'utf8'));
  const indicesHeader = indicesTable[0].map((col) => col === 'month' ? 'date' : col);
  const indicesRows = indicesTable.slice(1).map((cols) => cols.map((raw, i) => i === 0 ? isoDate(raw) : (numberCell(raw) ?? '')));
  writeCsv('commodities/indices_monthly.csv', indicesHeader, indicesRows, 0);

  // Monthly commodity prices, long format. Unit is per row because it varies by commodity.
  const pricesTable = parseCsv(readFileSync(join(zipDir, 'prices_monthly.csv'), 'utf8'));
  const pricesHeader = pricesTable[0].map((col) => col === 'month' ? 'date' : col);
  const pricesRows = pricesTable.slice(1).map((cols) => cols.map((raw, i) => {
    if (i === 0) return isoDate(raw);
    if (pricesHeader[i] === 'price' || pricesHeader[i] === 'mom_pct' || pricesHeader[i] === 'yoy_pct') {
      const value = numberCell(raw);
      return value == null ? '' : value;
    }
    return raw;
  }));
  summary.pricesRows = pricesRows.length;
  writeCsv('commodities/prices_monthly.csv', pricesHeader, pricesRows, 0);
  rawInventory.push([zipResolved.relPath, 'commodities', 'world_bank_zip', 'commodities/*.csv', 'used', archiveMembers.map((m) => `${m.name}:${m.bytes}`).join('; ')]);
} finally {
  rmSync(zipDir, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// Daily Futures & FX OHLC(V) (Investing.com Chinese exports, 1984-1990).
// Some futures contracts launched mid-period historically (e.g. Henry Hub NG 1990-04).
// ---------------------------------------------------------------------------
function parseInvestingOhlcFile(fileName) {
  const resolved = resolveRawFile(fileName);
  const buffer = readFileSync(resolved.absPath);
  const table = parseCsv(buffer.toString('utf8'));
  const header = table[0];
  const hasVolume = header.includes('交易量');
  const dateIdx = header.indexOf('日期');
  const closeIdx = header.indexOf('收盘');
  const openIdx = header.indexOf('开盘');
  const highIdx = header.indexOf('高');
  const lowIdx = header.indexOf('低');
  const volIdx = header.indexOf('交易量');
  const chgIdx = header.indexOf('涨跌幅');
  if (dateIdx < 0 || closeIdx < 0 || openIdx < 0 || highIdx < 0 || lowIdx < 0) {
    throw new Error(`${fileName}: unexpected Investing OHLC header ${JSON.stringify(header)}`);
  }
  const byDate = new Map();
  for (const cols of table.slice(1)) {
    const date = isoDate(cols[dateIdx]);
    const close = numberCell(cols[closeIdx]);
    const open = numberCell(cols[openIdx]);
    const rawHigh = numberCell(cols[highIdx]);
    const rawLow = numberCell(cols[lowIdx]);
    if (!(open > 0 && close > 0 && rawHigh > 0 && rawLow > 0)) {
      throw new Error(`${fileName} ${date}: non-positive OHLC price`);
    }
    const high = Math.max(rawHigh, open, close);
    const low = Math.min(rawLow, open, close);
    const rawVol = hasVolume && volIdx >= 0 ? String(cols[volIdx] ?? '').trim() : '';
    const volume = rawVol && rawVol !== '-' ? parseVolume(rawVol) : '';
    const changePct = chgIdx >= 0 ? (numberCell(cols[chgIdx]) ?? '') : '';
    byDate.set(date, { date, open, high, low, close, volume, changePct });
  }
  const rows = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  return { resolved, rows, hasVolume };
}

const FUTURES = [
  { id: 'CL', name: 'WTI原油期货', nameEn: 'WTI Crude Oil Futures', sector: '能源', unit: '美元/桶', file: 'WTI原油期货历史数据.csv' },
  { id: 'GC', name: '黄金期货', nameEn: 'Gold Futures', sector: '贵金属', unit: '美元/盎司', file: '黄金期货历史数据.csv' },
  { id: 'SI', name: '白银期货', nameEn: 'Silver Futures', sector: '贵金属', unit: '美元/盎司', file: '白银期货历史数据.csv' },
  { id: 'ZS', name: '美国大豆期货', nameEn: 'US Soybeans Futures', sector: '农产品', unit: '美分/蒲式耳', file: '美国大豆期货历史数据.csv' },
  { id: 'SB', name: '美国11号糖期货', nameEn: 'US Sugar #11 Futures', sector: '农产品', unit: '美分/磅', file: '美国11号糖期货历史数据.csv' },
  { id: 'RB', name: 'RBOB汽油期货', nameEn: 'RBOB Gasoline Futures', sector: '能源', unit: '美元/加仑', file: 'RBOB汽油期货历史数据.csv' },
  { id: 'HG', name: '铜期货', nameEn: 'COMEX Copper Futures', sector: '基本金属', unit: '美元/磅', file: '铜期货历史数据.csv' },
  { id: 'NG', name: '天然气期货', nameEn: 'Henry Hub Natural Gas Futures', sector: '能源', unit: '美元/百万英热', file: '天然气期货历史数据.csv' },
];
const futuresAssetRows = [];
const futuresOhlcvRows = [];
for (const fut of FUTURES) {
  const { resolved, rows, hasVolume } = parseInvestingOhlcFile(fut.file);
  futuresAssetRows.push([
    fut.id, fut.name, fut.nameEn, fut.sector, fut.unit, fut.file,
    rows[0].date, rows[rows.length - 1].date, rows.length, hasVolume ? 'true' : 'false',
  ]);
  for (const r of rows) {
    futuresOhlcvRows.push([r.date, fut.id, r.open, r.high, r.low, r.close, r.volume, r.changePct]);
  }
  rawInventory.push([resolved.relPath, 'futures', 'daily_ohlcv', 'futures/ohlcv_daily.csv', 'used', `contract_id=${fut.id}`]);
}
writeCsv('futures/assets.csv',
  ['contract_id', 'name', 'name_en', 'sector', 'unit', 'source_file', 'date_min', 'date_max', 'trading_days', 'has_volume'],
  futuresAssetRows, -1);
writeCsv('futures/ohlcv_daily.csv',
  ['date', 'contract_id', 'open', 'high', 'low', 'close', 'volume', 'change_pct'],
  futuresOhlcvRows, 0);

const FX_PAIRS = [
  { id: 'USDJPY', code: 'USD/JPY', name: '美元 / 日元', unit: '日元/美元', file: 'USD_JPY历史数据.csv' },
  { id: 'EURJPY', code: 'EUR/JPY', name: '欧元(ECU) / 日元', unit: '日元/欧元', file: 'EUR_JPY历史数据.csv' },
  { id: 'EURUSD', code: 'EUR/USD', name: '欧元(ECU) / 美元', unit: '美元/欧元', file: 'EUR_USD历史数据.csv' },
  { id: 'GBPUSD', code: 'GBP/USD', name: '英镑 / 美元', unit: '美元/英镑', file: 'GBP_USD历史数据.csv' },
  { id: 'JPYGBP', code: '100JPY/GBP', name: '百日元 / 英镑', unit: '英镑/百日元', file: 'JPY_GBP历史数据.csv' },
];
const fxPairRows = [];
const fxOhlcvRows = [];
for (const pair of FX_PAIRS) {
  const { resolved, rows } = parseInvestingOhlcFile(pair.file);
  fxPairRows.push([
    pair.id, pair.code, pair.name, pair.unit, pair.file,
    rows[0].date, rows[rows.length - 1].date, rows.length,
  ]);
  for (const r of rows) {
    fxOhlcvRows.push([r.date, pair.id, r.open, r.high, r.low, r.close, r.changePct]);
  }
  rawInventory.push([resolved.relPath, 'fx', 'daily_ohlc', 'fx/ohlcv_daily.csv', 'used', `pair_id=${pair.id}`]);
}
writeCsv('fx/pairs.csv',
  ['pair_id', 'code', 'name', 'unit', 'source_file', 'date_min', 'date_max', 'trading_days'],
  fxPairRows, -1);
writeCsv('fx/ohlcv_daily.csv',
  ['date', 'pair_id', 'open', 'high', 'low', 'close', 'change_pct'],
  fxOhlcvRows, 0);

// Inventory: account for every raw data file under res/ and res/已处理/.
const rawEntries = [];
for (const name of readdirSync(RAW)) {
  const full = join(RAW, name);
  if (statSync(full).isFile()) {
    rawEntries.push({ relPath: `res/${name}`, absPath: full, name });
  }
}
if (existsSync(RAW_PROCESSED) && statSync(RAW_PROCESSED).isDirectory()) {
  for (const name of readdirSync(RAW_PROCESSED)) {
    const full = join(RAW_PROCESSED, name);
    if (statSync(full).isFile()) {
      rawEntries.push({ relPath: `res/已处理/${name}`, absPath: full, name });
    }
  }
}
for (const entry of rawEntries) {
  if (!rawInventory.some((row) => row[0] === entry.relPath)) {
    if (entry.name === 'map') {
      rawInventory.push([entry.relPath, 'map', 'osm_xml_raw', '', 'deferred', 'OpenHistoricalMap raw OSM XML for offline PNG map rendering']);
    } else if (entry.name === '日经225指数历史数据.csv') {
      rawInventory.push([entry.relPath, 'macro', 'nikkei225_secondary', 'macro/observations.csv', 'superseded', 'superseded by FRED NIKKEI225 which covers full 1984 prologue']);
    } else {
      rawInventory.push([entry.relPath, 'unclassified', basename(entry.name), '', 'inbox_candidate', 'not mapped; move/convert manually']);
    }
  }
}
rawInventory.sort((a, b) => a[0].localeCompare(b[0]));
if (rawEntries.length !== rawInventory.length) throw new Error(`inventory count ${rawInventory.length} != raw file count ${rawEntries.length}`);
writeCsv('source_inventory.csv', ['source_file', 'dataset', 'raw_kind', 'canonical_output', 'status', 'notes'], rawInventory, -1);

const sources = rawEntries
  .slice()
  .sort((a, b) => a.relPath.localeCompare(b.relPath))
  .map((entry) => {
    const buffer = readFileSync(entry.absPath);
    return { path: entry.relPath, bytes: buffer.length, sha256: sha256(buffer) };
  });
const manifest = {
  schema_version: 1,
  dataset_version: 'curated-v1',
  generated_by: 'scripts/curate-data.mjs',
  raw_root: 'res/ (untouched raw downloads, local-only and ignored)',
  curated_root: 'data/curated/ (normalized outputs committed for reproducibility)',
  inbox: 'data/inbox/ (manual staging, not consumed)',
  analysis_window: { start: '1984-01-01', end: '1991-12-31', purpose: '原型72回合(1985-01..1990-12)及前后一年比较窗口；curated 全量保留，不截断' },
  sources,
  conventions: {
    encoding: 'UTF-8 without BOM', line_ending: 'LF', delimiter: ',', date: 'YYYY-MM-DD', decimal: '.',
    percentages: 'percentage points, e.g. 0.84 means 0.84%',
    equities_prices: 'JPY per share, source numeric precision; close and adj_close kept separately; do not treat either as guaranteed historical nominal price',
    equities_volume: 'shares, converted from K/M/B suffixed source; K/M/B display figures are approximate',
    macro_rates: 'percent per annum as published; JGB yields percent per annum',
  },
  equity_aliases: aliases.map(([source_file, asset_id, relation, canonical]) => ({ source_file, asset_id, relation, canonical_source_file: canonical })),
  archive_members: archiveMembers,
  quality_notes: [
    '股票源文件含两种收盘列：close(原表“收盘”)与adj_close(原表“调整后收盘”)；两者均保留，未自行重算复权因子，也未确认供应商复权方法。',
    '股票中文名文件的三菱电机/三菱汽车/三菱重工按名称与常见东证代码映射为6503/7211/7011，文件内无代码字段，属于名称推断映射。',
    '三菱地产.csv与8802历史数据.csv、9502历史数据 (1).csv与9502历史数据.csv各自字节完全一致，视为同一资产的重复文件，不重复计入24只资产。',
    '三菱汽车文件仅覆盖1988-12-05至1991-12-30；其余13只多从1984-01-04开始；8058截止1991-12-24，其余多数1991-12-30。',
    'FRED文件只做日期/数值规范化；频率、单位、标题按series_id元数据标注，未做季节调整、通胀调整或频率转换。JPNRGDPR单位按FRED/PWT口径标注为2017不变价美元百万。',
    'World Bank archive 的 prices_monthly 以 commodity/unit 分行；indices_monthly 保留源表各分项指数水平，源表未在文件中注明基期。commodities.csv是包含2026年近期值的快照摘要，不能当作游戏历史时点数据。',
    'JGB日频曲线仅保留可解析数值；源表中的“-”表示该期限无报价，输出为省略该(日期,期限)观测，不填零。',
    '所有百分比保持源百分数口径；写引擎月度参数时必须按对应年化/月度规则显式换算并记录，不可直接把百分数当月率。',
  ],
  outputs,
};
writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

console.log(JSON.stringify({
  raw_files: rawEntries.length,
  equities: assetRows.length,
  equity_rows: equityRows.length,
  macro_series: macroSeriesRows.length,
  macro_rows: macroRows.length,
  jgb_rows: jgbRows.length,
  commodities: summary.catalogRows,
  commodity_price_rows: summary.pricesRows,
  outputs: outputs.length,
  manifest: MANIFEST,
}, null, 2));
for (const output of outputs) console.log(`${output.path.padEnd(38)} rows=${String(output.rows).padStart(6)} bytes=${String(output.bytes).padStart(8)} ${output.date_min || ''}..${output.date_max || ''}`);
