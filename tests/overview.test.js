'use strict';

/*
 * Round-two overview tests: overviewSource boundary, Binance-style asset
 * header, seven market periods, candles/volume/MA, search/sort and UI purity.
 *
 * Run: node --test tests/overview.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');

function loadGame() {
  const sandbox = { console };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  for (const file of [
    'js/balance.js',
    'js/assets.js',
    'js/state.js',
    'js/simulate.js',
    'js/actions.js',
    'js/marketFixedData.js',
    'js/marketData.js',
    'js/overviewSource.js',
    'js/overview.js',
    'js/render.js',
    'js/main.js'
  ]) {
    vm.runInContext(
      fs.readFileSync(path.join(ROOT, file), 'utf8'),
      sandbox,
      { filename: file }
    );
  }
  return sandbox.Game;
}

const Game = loadGame();
const O = Game.overview;
const SRC = Game.overviewSource;
const A = Game.actions;
const B = Game.balance;
const M = Game.marketData;
const fresh = () => Game.state.initState(B.defaultSeed);

function settle(state, rounds) {
  let current = state;
  for (let i = 0; i < rounds; i++) {
    const result = A.settleTurn(current);
    assert.equal(result.ok, true, result.msg);
    current = result.state;
  }
  return current;
}

test('the initial view model is pure and exposes the full Binance-style terminal data', () => {
  const state = fresh();
  const before = JSON.stringify(state);
  const ui = O.defaultUi();

  const model = O.buildModel(state, ui);
  const second = O.buildModel(state, ui);
  assert.deepEqual(second, model);
  assert.equal(JSON.stringify(state), before, 'building the view model must not mutate state');

  assert.equal(model.header.round, 1);
  assert.equal(model.header.turns, 72);
  assert.equal(model.header.monthLabel, '1985-01');
  assert.equal(model.header.status.key, 'running');
  assert.equal(model.account.equity, 1000);
  assert.equal(model.settlement.operatingCash, 1000);
  assert.equal(model.settlement.canSettle, true);

  assert.equal(model.assetHeader.identity.name, '股票综合指数');
  assert.equal(model.assetHeader.identity.kind, 'stockIndex');
  assert.equal(model.assetHeader.identity.avatar, 'stockIndex');
  assert.equal(model.assetHeader.identity.sector, '市场综合');
  assert.equal(model.assetHeader.value, 10000);
  assert.equal(model.assetHeader.unit, '点');
  assert.equal(model.assetHeader.monthChange.bp, 180);
  assert.equal(model.assetHeader.monthChange.tone, 'up');
  assert.equal(model.assetHeader.monthChange.text, '+177 (+1.80%)');
  assert.equal(
    model.assetHeader.stats.map((item) => item.label).join(','),
    '本月涨跌,本月最高,本月最低,本月成交量,本月成交额'
  );
  const stats = M.getStats(state, 'index', '1d');
  assert.equal(model.assetHeader.stats[1].valueText, '10,090');
  assert.equal(model.assetHeader.stats[2].valueText, '9,735');
  assert.equal(model.assetHeader.stats[4].title, O.formatNumber(stats.monthTurnover));

  assert.equal(model.chart.period, '15m');
  assert.equal(model.chart.kind, 'candle');
  assert.equal(model.chart.empty, false);
  assert.equal(model.chart.count, 640);
  assert.equal(model.chart.records.length, 640);
  assert.match(model.chart.sourceNote, /模拟行情/);
  assert.equal(model.chart.records.every((rec) => Number.isFinite(rec.close)), true);
  assert.equal(model.chart.records.every((rec) => rec.volume > 0), true);
  assert.equal(model.chart.latest.ma7 != null, true);
  assert.equal(model.chart.latest.ma25 != null, true);
  assert.equal(model.chart.latest.ma99 != null, true);
  assert.equal(model.chart.periods.map((p) => p.label).join(','), '分时,1秒,15分钟,1小时,4小时,1天,1周');

  assert.equal(model.selector.activeTab, 'stocks');
  assert.equal(model.selector.totalInTab, 13);
  assert.equal(model.selector.matched, 13);
  assert.equal(model.selector.sortKey, 'name');
  assert.equal(model.selector.sortDir, 'asc');
  assert.equal(model.selector.columns.length, 3);
  assert.equal(model.selector.columns[0].ariaSort, 'ascending');
  assert.equal(model.selector.empty, false);
  assert.equal(model.ticker.length, 22);
  assert.equal(model.ticker[0].code, 'INDEX');
  assert.equal(model.ticker[0].value, 10000);
  assert.equal(model.news.total, 1);
  assert.equal(model.news.unreadCount, 1);
});

test('overviewSource is the single read boundary and delegates market data without mutation', () => {
  const required = [
    'getHeader', 'getAccount', 'getSettlement', 'getEconomic', 'getAssets', 'getAsset',
    'getPeriods', 'getSeries', 'getIndicators', 'getStats', 'getMonthly', 'getNews',
    'getTicker', 'getAssetSummary'
  ];
  for (const name of required) assert.equal(typeof SRC[name], 'function', name);
  assert.equal(SRC.describe().provider, 'Game.marketData');
  assert.equal(SRC.describe().readOnly, true);

  const state = fresh();
  const before = JSON.stringify(state);
  const assets = SRC.getAssets(state);
  assert.equal(assets.length, 22);
  const stock = SRC.getAsset(state, 'S-008');
  assert.equal(stock.name, '野村证券');
  assert.equal(stock.sector, '证券');
  assert.equal(stock.category, '上市股票');
  assert.equal(stock.sectorTone, 'finance');
  assert.equal(SRC.getAsset(state, 'L-001').sector, '商业地产');
  assert.equal(SRC.getAsset(state, 'L-001').category, '商业地块');
  assert.equal(SRC.getAsset(state, 'not-real'), null);

  const series = SRC.getSeries(state, 'S-008', '1d');
  assert.equal(series.available, true);
  assert.equal(series.bars.length, 20);
  assert.notEqual(series, M.getSeries(state, 'S-008', '1d'), 'envelopes are fresh objects');
  assert.equal(SRC.getIndicators(state, 'S-008', '1d').ma.ma7.length, 20);
  assert.equal(SRC.getStats(state, 'S-008', '1d').current, 140);
  assert.equal(SRC.getMonthly(state, 'S-008').bars.length, 1);
  assert.equal(JSON.stringify(state), before);
});

test('asset headers cover index, stock and parcel identities with supported monthly statistics', () => {
  const state = fresh();
  const stock = O.buildModel(state, { selectedAsset: 'S-008' }).assetHeader;
  assert.equal(stock.identity.name, '野村证券');
  assert.equal(stock.identity.code, 'S-008');
  assert.equal(stock.identity.kind, 'stock');
  assert.equal(stock.identity.ticker, 'H');
  assert.equal(stock.identity.sector, '证券');
  assert.equal(stock.value, 140);
  assert.equal(stock.unit, '万元/股');
  const pro = M.getPrologue(state, 'S-008');
  assert.equal(stock.monthChange.bp, pro.changeBp);
  assert.equal(stock.monthChange.amount, pro.close - pro.open);
  assert.equal(stock.stats[1].valueText, String(pro.high));
  assert.equal(stock.stats[2].valueText, String(pro.low));
  const stockStats = M.getStats(state, 'S-008', '1d');
  assert.equal(stock.stats[3].valueText, O.formatCompact(stockStats.monthVolume));
  assert.equal(stock.stats[4].valueText, O.formatCompact(stockStats.monthTurnover));
  assert.equal(stock.stats.some((item) => /市值|PE|人民币/.test(item.label)), false);

  const parcel = O.buildModel(state, { selectedAsset: 'L-001' }).assetHeader;
  assert.equal(parcel.identity.kind, 'land');
  assert.equal(parcel.identity.name, '银座核心商业地块');
  assert.equal(parcel.identity.sector, '商业地产');
  assert.equal(parcel.value, 900);
  assert.equal(parcel.unit, '万元');
  assert.notEqual(parcel.monthChange.bp, null, 'fixed prologue gives an initial display change');
});

test('all seven periods are real simulated datasets with correct kinds, timestamps, MA and volume', () => {
  const state = fresh();
  const before = JSON.stringify(state);
  const expected = [
    ['minute', 'intraday', 480, 'number'],
    ['1s', 'candle', 300, 'number'],
    ['15m', 'candle', 640, 'number'],
    ['1h', 'candle', 160, 'number'],
    ['4h', 'candle', 40, 'number'],
    ['1d', 'candle', 20, 'string'],
    ['1w', 'candle', 4, 'string']
  ];

  for (const [period, kind, count, timeType] of expected) {
    const model = O.buildModel(state, { selectedAsset: 'S-001', period });
    const chart = model.chart;
    assert.equal(chart.period, period);
    assert.equal(chart.kind, kind, period);
    assert.equal(chart.empty, false, period);
    assert.equal(chart.count, count, period);
    assert.equal(chart.records.length, count, period);
    assert.equal(chart.indicators.available, true, period);
    assert.equal(chart.stats.available, true, period);
    assert.equal(chart.records.every((rec) => typeof rec.time === timeType), true, period + ' time type');
    assert.equal(chart.records.every((rec) => rec.volume > 0 && rec.turnover > 0), true, period + ' volume');
    assert.equal(chart.periods.filter((p) => p.active).map((p) => p.id).join(','), period);

    if (kind === 'intraday') {
      assert.equal(chart.records.every((rec) => Number.isFinite(rec.price) && Number.isFinite(rec.avgPrice)), true);
      assert.equal(chart.latest.avgPrice, M.getSeries(state, 'S-001', period).points.slice(-1)[0].avgPrice);
    } else {
      assert.equal(chart.records.every((rec) =>
        rec.low <= Math.min(rec.open, rec.close) && rec.high >= Math.max(rec.open, rec.close)
      ), true, period + ' OHLC invariants');
      assert.equal(chart.records.every((rec) => rec.open > 0 && rec.close > 0 && rec.high > 0 && rec.low > 0), true);
      assert.equal(chart.indicators.ma.ma7.length, count);
      assert.equal(chart.indicators.ma.ma7.every((item) => item === null || Number.isFinite(item.value)), true);
    }
  }

  const daily = O.buildModel(state, { selectedAsset: 'S-001', period: '1d' }).chart;
  assert.equal(daily.records[0].ma25, null, 'insufficient MA samples stay null, never NaN');
  assert.equal(daily.records[0].ma99, null);
  assert.equal(Number.isFinite(daily.records[6].ma7), true);
  assert.equal(JSON.stringify(state), before, 'simulated market display must not mutate state');
});

test('the generator is deterministic for the same state and exposes all 22 assets at t=0', () => {
  const state = fresh();
  const before = JSON.stringify(state);
  const keys = SRC.getAssets(state).map((asset) => asset.key);
  assert.equal(keys.length, 22);
  let rising = 0;
  let falling = 0;
  for (const key of keys) {
    const first = O.buildModel(state, { selectedAsset: key, period: '1d' });
    assert.equal(first.chart.empty, false, key);
    assert.equal(first.chart.count > 0, true, key);
    assert.equal(first.chart.selected.key, key);
    if (first.assetHeader.monthChange.bp > 0) rising += 1;
    if (first.assetHeader.monthChange.bp < 0) falling += 1;
  }
  for (const key of ['S-008', 'L-001']) {
    const first = O.buildModel(state, { selectedAsset: key, period: '1d' });
    const second = O.buildModel(state, { selectedAsset: key, period: '1d' });
    assert.equal(first.chart.signature, second.chart.signature, key + ' stable signature');
    assert.equal(JSON.stringify(first.chart.records), JSON.stringify(second.chart.records), key + ' deterministic');
  }
  assert.ok(rising > 0 && falling > 0, 'fixed prologue is diverse');
  assert.equal(JSON.stringify(state), before);
  assert.equal(state.history.length, 0, 'display market feed never writes settled history');
});

test('price/MA/volume legends are split into separate rows with visible change amount and data', () => {
  const state = fresh();
  const model = O.buildModel(state, { period: '15m' });
  const record = model.chart.latest;
  assert.equal(typeof record.change, 'number');
  assert.equal(record.change, record.close - (model.chart.records[model.chart.records.length - 2].close));

  const top = Game.render.overviewLegend(record, 'candle', '15m');
  assert.equal((top.match(/class="legend-row /g) || []).length, 2);
  assert.match(top, /legend-row legend-ohlc/);
  assert.match(top, /legend-row legend-ma/);
  for (const label of ['时间', '开', '高', '低', '收', '涨跌额', '涨跌幅', '振幅']) {
    assert.equal(top.includes('>' + label + '<'), true, 'top legend has ' + label);
  }
  for (const label of ['MA7', 'MA25', 'MA99']) {
    assert.equal(top.includes('>' + label + '<'), true, 'MA row has ' + label);
  }
  assert.ok(top.indexOf('涨跌额') > top.indexOf('>收<'), 'change amount follows OHLC');
  assert.equal(top.includes('>Vol<'), false, 'volume is not mixed into the OHLC/MA rows');
  assert.equal(top.includes('成交额'), false);
  assert.equal(top.includes(O.formatSignedNumber(record.change)), true);
  assert.equal(top.includes(O.formatSignedBpPercent(record.changeBp, 2)), true);
  assert.equal(top.includes(O.formatBpPercent(record.amplitudeBp, 2)), true);
  assert.equal(top.includes(O.formatNumber(record.ma7)), true);

  const volume = Game.render.overviewVolumeLegend(record);
  assert.match(volume, /legend-volume/);
  assert.equal(volume.includes('>Vol<'), true);
  assert.equal(volume.includes('成交额'), true);
  assert.equal(volume.includes(O.formatCompact(record.volume)), true);
  assert.equal(volume.includes(O.formatCompact(record.turnover)), true);
  assert.equal(volume.includes('MA7'), false);
  assert.equal(volume.includes('>开<'), false);

  const intradayModel = O.buildModel(state, { period: 'minute' });
  const intradayTop = Game.render.overviewLegend(intradayModel.chart.latest, 'intraday', 'minute');
  assert.equal((intradayTop.match(/class="legend-row /g) || []).length, 1);
  for (const label of ['时间', '价', '均价', '涨跌额', '涨跌幅']) {
    assert.equal(intradayTop.includes('>' + label + '<'), true, 'intraday legend has ' + label);
  }
  assert.equal(intradayTop.includes('MA7'), false);
  assert.equal(intradayTop.includes('>Vol<'), false);
  const intradayVolume = Game.render.overviewVolumeLegend(intradayModel.chart.latest);
  assert.equal(intradayVolume.includes('>Vol<'), true);
  assert.equal(intradayVolume.includes('成交额'), true);
});

test('watchlist rows keep an empty logo slot, then name, then code without colored avatars', () => {
  const state = fresh();
  const selector = O.buildModel(state, {}).selector;
  const rows = Game.render.overviewAssetRows(selector);
  const row = rows.match(/<button[^>]*data-asset-key="S-008"[^>]*>[\s\S]*?<\/button>/)[0];
  assert.equal(row.includes('class="asset-logo-slot"'), true);
  assert.equal(row.includes('asset-avatar'), false);
  assert.equal(row.includes('avatar-letter'), false);
  assert.ok(row.indexOf('asset-logo-slot') < row.indexOf('asset-name'));
  assert.ok(row.indexOf('asset-name') < row.indexOf('asset-code'));
  assert.match(row, /<span class="asset-name">野村证券<\/span><span class="asset-code">S-008<\/span>/);
});

test('a real settlement keeps official monthly anchors while simulated intraday periods stay separate', () => {
  const state = settle(fresh(), 1);
  const model = O.buildModel(state, O.defaultUi());
  assert.equal(model.selector.activeTab, 'stocks');
  assert.equal(model.header.round, 2);
  assert.equal(model.chart.count, 1280, '640 prologue + 640 first settled month for 15m');
  assert.equal(model.chart.stats.settledMonths, 1);

  const stock = O.buildModel(state, { selectedAsset: 'S-001', period: '1d' }).chart;
  const realCandle = state.lastTurn.stockCandles['S-001'];
  const lastRealDay = stock.records[stock.count - 1];
  assert.equal(lastRealDay.close, realCandle.close);
  const monthly = M.getMonthly(state, 'S-001');
  const settledMonth = monthly.bars.find((bar) => bar.settled === true);
  assert.equal(settledMonth.open, realCandle.open);
  assert.equal(settledMonth.high, realCandle.high);
  assert.equal(settledMonth.low, realCandle.low);
  assert.equal(settledMonth.close, realCandle.close);
  assert.equal(stock.records[0].time, '1984-12-03', 'fixed prologue remains in front of settled history');
  assert.equal(state.history.length, 1);

  const stockHeader = O.buildModel(state, { selectedAsset: 'S-001' }).assetHeader;
  assert.equal(stockHeader.monthChange.bp,
    Math.round((realCandle.close - realCandle.open) * 10000 / realCandle.open));
  const indexRow = O.buildModel(state, {}).selector.items.find((item) => item.key === 'index');
  assert.equal(indexRow.changeBp, state.lastTurn.indexG);
});

test('search filters only the active tab by code or name and never changes the selected chart asset', () => {
  const state = fresh();
  const byName = O.buildModel(state, { query: '野村' });
  assert.equal(byName.selector.items.length, 1);
  assert.equal(byName.selector.items[0].key, 'S-008');
  assert.equal(byName.selector.summary, '显示 1 / 13 项');
  assert.equal(byName.selector.hasQuery, true);
  assert.equal(byName.chart.selected.key, 'index', 'filtering does not change the selected asset');

  const byCode = O.buildModel(state, { query: 's-0' });
  assert.equal(byCode.selector.items.length, 12, 'all S-00x stocks, not the index');
  assert.equal(byCode.selector.items.some((item) => item.group !== 'stocks'), false);

  const codeWithTicker = O.buildModel(state, { query: 'h' });
  assert.equal(codeWithTicker.selector.items.some((item) => item.key === 'S-008'), true,
    'stock ticker H is searchable');

  const keptSelection = O.buildModel(state, { selectedAsset: 'S-008', query: '大和' });
  assert.equal(keptSelection.selector.items.length, 1);
  assert.equal(keptSelection.selector.items[0].key, 'S-001');
  assert.equal(keptSelection.chart.selected.key, 'S-008', 'selected asset can be filtered out yet remain on chart');

  const none = O.buildModel(state, { query: '不存在的公司' });
  assert.equal(none.selector.items.length, 0);
  assert.equal(none.selector.matched, 0);
  assert.equal(none.selector.empty, true);
  assert.match(none.selector.emptyText, /没有匹配/);
  assert.equal(none.chart.selected.key, 'index');

  const land = O.buildModel(state, { selectedAsset: 'L-001', query: '横滨' });
  assert.equal(land.selector.activeTab, 'land');
  assert.equal(land.selector.items.length, 1);
  assert.equal(land.selector.items[0].key, 'L-008');
  assert.equal(land.selector.totalInTab, 9);
  assert.equal(land.chart.selected.key, 'L-001');
});

test('watchlist sorting handles Chinese names, numeric price/change and keeps null values last', () => {
  const state = settle(fresh(), 2);
  const byName = O.buildModel(state, { selectedAsset: 'L-001', sortKey: 'name', sortDir: 'asc' });
  const names = byName.selector.items.map((item) => item.name);
  const expectedNames = names.slice().sort((a, b) => a.localeCompare(b, 'zh-CN'));
  assert.equal(JSON.stringify(names), JSON.stringify(expectedNames));
  assert.equal(byName.selector.columns[0].arrow, '↑');
  assert.equal(byName.selector.columns[0].ariaSort, 'ascending');

  const nameDesc = O.buildModel(state, { selectedAsset: 'L-001', sortKey: 'name', sortDir: 'desc' });
  const descNames = nameDesc.selector.items.map((item) => item.name);
  assert.equal(JSON.stringify(descNames), JSON.stringify(expectedNames.slice().reverse()));
  assert.equal(nameDesc.selector.columns[0].arrow, '↓');
  assert.equal(nameDesc.selector.columns[0].ariaSort, 'descending');
  assert.equal(nameDesc.selector.columns[1].ariaSort, 'none');

  const priceAsc = O.buildModel(state, { selectedAsset: 'L-001', sortKey: 'price', sortDir: 'asc' }).selector.items.map((i) => i.price);
  const priceDesc = O.buildModel(state, { selectedAsset: 'L-001', sortKey: 'price', sortDir: 'desc' }).selector.items.map((i) => i.price);
  assert.equal(priceAsc.every((v, i) => i === 0 || priceAsc[i - 1] <= v), true);
  assert.equal(priceDesc.every((v, i) => i === 0 || priceDesc[i - 1] >= v), true);

  const changeDesc = O.buildModel(state, { selectedAsset: 'L-001', sortKey: 'change', sortDir: 'desc' });
  const changes = changeDesc.selector.items.map((item) => item.changeBp);
  assert.equal(changes.some((value) => value == null), true, 'parcels have no official monthly change');
  let seenNull = false;
  for (const value of changes) {
    if (value == null) seenNull = true;
    else assert.equal(seenNull, false, 'non-null values must precede nulls in descending order');
  }
  const changeAsc = O.buildModel(state, { selectedAsset: 'L-001', sortKey: 'change', sortDir: 'asc' });
  const ascValues = changeAsc.selector.items.map((item) => item.changeBp);
  let seenNullAsc = false;
  for (const value of ascValues) {
    if (value == null) seenNullAsc = true;
    else assert.equal(seenNullAsc, false, 'nulls stay last even in ascending order');
  }
  assert.equal(changeDesc.selector.sortKey, 'change');
  assert.equal(changeDesc.selector.columns[2].ariaSort, 'descending');
});

test('UI normalization is presentation-only and validates period/search/sort values', () => {
  const state = fresh();
  const ui = O.normalizeUi({
    selectedAsset: 'not-real', selectorTab: 'land', period: 'nope',
    query: '银座', sortKey: 'not-a-column', sortDir: 'sideways', newsExpanded: 1
  }, state);
  assert.equal(ui.selectedAsset, 'land-index');
  assert.equal(ui.selectorTab, 'land');
  assert.equal(ui.period, '15m');
  assert.equal(ui.query, '银座');
  assert.equal(ui.sortKey, 'name');
  assert.equal(ui.sortDir, 'asc');
  assert.equal(ui.newsExpanded, false);

  const unknownAsset = O.normalizeUi({ selectedAsset: 'bogus', period: 'minute' }, state);
  assert.equal(unknownAsset.selectedAsset, 'index');
  assert.equal(unknownAsset.period, 'minute');
  assert.equal(JSON.stringify(state), JSON.stringify(fresh()));
});

test('news expansion and unread actions still use the real state/action interfaces', () => {
  const state = settle(fresh(), 26);
  const collapsed = O.buildModel(state, { newsExpanded: false, period: '1w' });
  const expanded = O.buildModel(state, { newsExpanded: true, period: '1w' });
  assert.ok(collapsed.news.total >= 5);
  assert.equal(collapsed.news.items.length, 3);
  assert.equal(collapsed.news.hasMore, true);
  assert.equal(expanded.news.items.length, expanded.news.total);
  assert.equal(expanded.news.unreadCount, collapsed.news.total);

  const original = Game.state.cloneState(state);
  const marked = A.markAllNewsRead(state);
  assert.equal(marked.ok, true);
  const afterAll = O.buildModel(marked.state, { period: '1w' });
  assert.equal(afterAll.news.unreadCount, 0);
  assert.equal(afterAll.news.items.every((item) => item.read), true);
  assert.equal(O.buildModel(original, { period: '1w' }).news.unreadCount, collapsed.news.total);

  const one = A.markNewsRead(state, 'N-001');
  assert.equal(one.ok, true);
  const modelOne = O.buildModel(one.state, { newsExpanded: true, period: '1w' });
  assert.equal(modelOne.news.unreadCount, collapsed.news.total - 1);
  assert.equal(modelOne.news.items.find((item) => item.id === 'N-001').read, true);
});

test('paused and completed states remain represented without ordinary trading actions', () => {
  const finished = Game.dev.runTurns(72, { scenario: 'start', silent: true }).state;
  const done = O.buildModel(finished, { period: '1w' });
  assert.equal(done.header.status.key, 'survived');
  assert.equal(done.settlement.canSettle, false);
  const htmlDone = Game.render.app(finished, '', 'overview');
  assert.match(htmlDone, /游戏结束/);
  assert.equal(htmlDone.includes('data-action="settleTurn"'), false);

  const paused = Game.state.cloneState(fresh());
  paused.flags.interestShort = true;
  paused.flags.interestShortfall = 7;
  paused.cash = -7;
  paused.pendingSettlement = {
    round: 1, rent: 0, dividend: 0, interestDue: 7, shortfall: 7,
    pendingSellImpactOpening: 0, resolution: null, extraMargin: null,
    forcedOverReason: '', interestShort: true
  };
  paused.t = 1;
  Game.sim.refresh(paused);
  const pausedModel = O.buildModel(paused, { period: '1w' });
  assert.equal(pausedModel.header.status.key, 'paused');
  assert.equal(pausedModel.settlement.canSettle, false);
  const htmlPaused = Game.render.app(paused, '', 'overview');
  assert.match(htmlPaused, /role="dialog"/);
  assert.match(htmlPaused, /借新还息/);
  assert.equal(htmlPaused.includes('data-action="settleTurn"'), false);
});
