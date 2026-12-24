import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import { build } from 'esbuild';
import { beforeAll, describe, expect, test } from 'vitest';

const root = process.cwd();

let runtimeCode = '';
let v2: any;
let legacy: any;
let EngineV2: any;
let G2: any;
beforeAll(async () => {
  const runtimePath = resolve(root, 'public/engine-v2/runtime.js');
  if (existsSync(runtimePath)) {
    runtimeCode = readFileSync(runtimePath, 'utf8');
  } else {
    // Fallback for a clean checkout: build the same entry in memory.
    const result = await build({
      entryPoints: [resolve(root, 'src/bridge/browser.ts')],
      bundle: true,
      format: 'iife',
      platform: 'browser',
      target: 'es2020',
      minify: true,
      legalComments: 'none',
      write: false,
    });
    runtimeCode = result.outputFiles[0]!.text;
  }
  v2 = loadGame('?engine=v2');
  legacy = loadGame('');
  EngineV2 = v2.EngineV2;
  G2 = v2.Game;
});

function loadGame(search: string): any {
  const sandbox: any = { console, structuredClone, location: { search } };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  const files = [
    'js/engineV2Mode.js',
    'js/overviewV2Source.js',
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
    'js/main.js',
  ];
  vm.runInContext(runtimeCode, sandbox, { filename: 'public/engine-v2/runtime.js' });
  for (const file of files) {
    vm.runInContext(readFileSync(resolve(root, file), 'utf8'), sandbox, { filename: file });
  }
  return { Game: sandbox.Game, EngineV2: sandbox.EngineV2 };
}

function newV2State(): any {
  return EngineV2.createGame(EngineV2.defaultPhase1Config);
}

function advance(state: any, id: string): any {
  const result = EngineV2.dispatch(
    state,
    { type: 'AdvanceMonth', commandId: id, expectedRevision: state.revision },
    state.revision,
  );
  expect(result.ok).toBe(true);
  return result.state;
}

describe('browser engine-v2 bridge', () => {
  test('runtime exposes only the public engine API and dispatch is the mutation path', () => {
    const api = EngineV2;
    expect(Object.isFrozen(api)).toBe(true);
    expect(api.defaultPhase1Config).toMatchObject({ version: 'phase1-v1', initialCashYen: 3_000_000 });
    for (const name of [
      'createGame', 'dispatch', 'getView', 'monthLabelFor',
      'availableBorrowingYen', 'poolCapacityYen', 'netWorthYen', 'totalPoolDebt',
      'totalUnpaidInterest', 'monthlyInterestYen', 'currentReferencePrice', 'riskAverseMetrics',
    ]) {
      expect(typeof api[name], name).toBe('function');
    }
    for (const internal of [
      'executeLadderTrade', 'originateLoan', 'repayContract', 'settleMonthInDraft',
      'settleCreditMonth', 'refreshMarketStep', 'buildLadder', 'applyBuy',
    ]) {
      expect(api[internal], internal).toBeUndefined();
    }

    const state = newV2State();
    expect(state.schemaVersion).toBe(1);
    expect(state.monthIndex).toBe(0);
    expect(state.revision).toBe(0);
    expect(state.cashYen).toBe(3_000_000);
    expect(api.getView(state).priceYen).toBe(800);

    const command = { type: 'AdvanceMonth', commandId: 'bridge-1', expectedRevision: 0 };
    const first = api.dispatch(state, command, state.revision);
    expect(first.ok).toBe(true);
    expect(first.state.revision).toBe(1);
    expect(first.state.monthIndex).toBe(1);
    expect(api.getView(first.state).monthLabel).toBe('1985-02');
    expect(api.getView(first.state).priceYen).toBe(815);

    // Same commandId + same fingerprint is idempotent: state reference and revision do not change.
    const replay = api.dispatch(first.state, command, first.state.revision);
    expect(replay.ok).toBe(true);
    expect(replay.state).toBe(first.state);
    expect(replay.state.revision).toBe(1);

    const stale = api.dispatch(first.state, { type: 'AdvanceMonth', commandId: 'bridge-2', expectedRevision: 0 }, 0);
    expect(stale.ok).toBe(false);
    expect(stale.error.code).toBe('STALE_REVISION');
    expect(stale.state).toBe(first.state);

    const mode = G2.engineV2Mode;
    expect(mode.detectFromLocation({ search: '?engine=v2' })).toBe('v2');
    expect(mode.detectFromLocation({ search: '?x=1&engine=v2&y=2' })).toBe('v2');
    expect(mode.detectFromLocation({ search: '?engine=legacy' })).toBe('legacy');
    expect(mode.detectFromLocation({ search: '' })).toBe('legacy');
  });

  test('v2 provider exposes one 8058 asset, only the 1M candle period and honest units/notes', () => {
    const SRC = G2.overviewSource;
    const O = G2.overview;
    const state = newV2State();
    const before = JSON.stringify(state);

    expect(SRC.describe().provider).toBe('Game.engineV2');
    expect(SRC.describe().readOnly).toBe(true);
    expect(SRC.describe().periods).toEqual(['1M']);
    expect(SRC.getPeriods(state)).toEqual([{ id: '1M', label: '月线', kind: 'candle' }]);
    expect(SRC.getTabs(state)).toEqual([{ id: 'stocks', label: '股票' }]);
    expect(SRC.getDefaultPeriod()).toBe('1M');
    expect(SRC.getDefaultAsset(state, 'stocks')).toBe('8058');

    const assets = SRC.getAssets(state);
    expect(assets).toHaveLength(1);
    expect(assets[0]).toMatchObject({
      key: '8058', code: '8058', ticker: '8058', name: '三菱商事', sector: '综合商社',
      group: 'stocks', kind: 'stock', unit: '日元/股',
    });
    expect(SRC.getAsset(state, '8058')).toMatchObject({ name: '三菱商事', sector: '综合商社' });
    expect(SRC.getAsset(state, 'index')).toBeNull();
    expect(SRC.getAsset(state, 'S-008')).toBeNull();

    const series = SRC.getSeries(state, '8058', '1M');
    expect(series.available).toBe(true);
    expect(series.kind).toBe('candle');
    expect(series.engineV2).toBe(true);
    expect(series.bars).toHaveLength(1);
    expect(series.bars[0]).toMatchObject({
      time: '1985-01-01', monthIndex: 0, open: 800, high: 800, low: 800, close: 800,
      volume: 0, turnover: 0, settled: false,
    });
    expect(series.sourceNote).toContain('结算价月线');
    expect(series.sourceNote).toContain('开收区间');
    expect(series.sourceNote).toContain('不是真实盘中高低');
    expect(series.sourceNote).toContain('固定参考路径');
    expect(series.sourceNote).toContain('非真实历史');
    expect(series.sourceNote).toContain('成交量/额');
    expect(series.sourceNote).toContain('显示0');
    expect(SRC.getSeries(state, '8058', '15m').available).toBe(false);
    expect(SRC.getSeries(state, 'index', '1M').available).toBe(false);

    const indicators = SRC.getIndicators(state, '8058', '1M');
    expect(indicators.available).toBe(true);
    expect(indicators.ma.ma7).toHaveLength(1);
    expect(indicators.ma.ma7[0]).toBeNull();
    expect(indicators.ma.ma25[0]).toBeNull();
    expect(indicators.ma.ma99[0]).toBeNull();

    const stats = SRC.getStats(state, '8058', '1M');
    expect(stats.available).toBe(true);
    expect(stats.current).toBe(800);
    expect(stats.previousClose).toBe(800);
    expect(stats.monthVolume).toBeNull();
    expect(stats.monthTurnover).toBeNull();
    expect(stats.volumeAvailable).toBe(false);

    const monthly = SRC.getMonthly(state, '8058');
    expect(monthly.available).toBe(true);
    expect(monthly.bars).toHaveLength(1);
    expect(SRC.getPrologue(state, '8058').available).toBe(false);

    const summary = SRC.getAssetSummary(state, '8058');
    expect(summary.current).toBe(800);
    expect(summary.unit).toBe('日元/股');
    expect(summary.month).toMatchObject({ open: 800, high: 800, low: 800, close: 800, change: 0, changeBp: 0 });
    expect(summary.month.volume).toBeNull();
    expect(summary.month.turnover).toBeNull();

    // Display-only unit conversion: yen -> 万元 (300 = 3,000,000 yen); no economic recalculation.
    const account = SRC.getAccount(state);
    expect(account).toMatchObject({ engineV2: true, unit: '万元', equity: 300, cash: 300, debt: 0, availableBorrow: 0 });
    expect(account.ltvBp).toBe(8000);
    expect(account.discountBp).toBe(6000);
    expect(account.annualRateBp).toBe(650);

    const settlement = SRC.getSettlement(state);
    expect(settlement).toMatchObject({ engineV2: true, rent: 0, dividend: 0, income: 0, canSettle: true, buttonLabel: '结算下一月' });
    expect(settlement.note).toContain('五池重定价');
    expect(settlement.note).toContain('计息');
    expect(settlement.note).toContain('追保');
    expect(settlement.note).toContain('强平');
    expect(settlement.flow.some((item: any) => item.label === '租金收入' && item.value === 0)).toBe(true);

    const economy = SRC.getEconomic(state);
    const labels = economy.flatMap((group: any) => group.metrics.map((metric: any) => metric.label));
    for (const expected of [
      '年利率', '月利率', '抵押折扣', 'LTV 上限', '实际波动率', '持仓集中度',
      '稳健半价差(bp)', '有效买深(股)', '买深系数',
      '基准 core', '趋势 trend', '价值 value', '稳健 riskAverse', '最后资本 backstop',
    ]) {
      expect(labels).toContain(expected);
    }
    expect(labels).not.toEqual(expect.arrayContaining(['地价指数', '本月地价', '市场热度', '收购压力']));
    expect(economy.flatMap((group: any) => group.metrics).find((m: any) => m.key === 'annualRate').raw).toBe(650);

    expect(SRC.getTicker(state)).toEqual([
      expect.objectContaining({ key: '8058', code: '8058', name: '三菱商事', value: 800, unit: '日元/股', changeBp: 0, tone: 'flat' }),
    ]);
    expect(SRC.getNews(state)).toEqual([]);
    expect(SRC.getPlainStockSector('8058')).toBe('综合商社');

    const ui = O.defaultUi(state);
    expect(ui).toMatchObject({ selectedAsset: '8058', selectorTab: 'stocks', period: '1M', sortKey: 'name', sortDir: 'asc' });
    const normalized = O.normalizeUi({
      selectedAsset: 'bogus', selectorTab: 'land', period: '15m', sortKey: 'nope', sortDir: 'sideways',
    }, state);
    expect(normalized).toMatchObject({ selectedAsset: '8058', selectorTab: 'stocks', period: '1M', sortKey: 'name', sortDir: 'asc' });

    const model = O.buildModel(state, {});
    expect(model.header).toMatchObject({
      round: 1, turns: 48, monthLabel: '1985-01', engineV2: true, engine: 'v2',
      datasetLabel: '固定参考路径（模拟）· 新引擎',
      status: { key: 'running', label: '进行中' },
    });
    expect(model.header.datasetLabel).toContain('固定参考路径（模拟）');
    expect(model.account).toMatchObject({ equity: 300, cash: 300, debt: 0, engineV2: true });
    expect(model.settlement.canSettle).toBe(true);
    expect(model.settlement.buttonLabel).toBe('结算下一月');
    expect(model.assetHeader.identity).toMatchObject({ key: '8058', code: '8058', name: '三菱商事', sector: '综合商社', unit: '日元/股' });
    expect(model.assetHeader.value).toBe(800);
    expect(model.assetHeader.unit).toBe('日元/股');
    expect(model.assetHeader.stats.map((item: any) => item.label)).toEqual([
      '本月涨跌', '开收区间高', '开收区间低', '本月成交量', '本月成交额',
    ]);
    expect(model.assetHeader.stats[3].valueText).toBe('—');
    expect(model.assetHeader.stats[4].valueText).toBe('—');
    expect(model.chart).toMatchObject({ period: '1M', kind: 'candle', engineV2: true, count: 1, empty: false });
    expect(model.chart.periods).toEqual([{ id: '1M', label: '月线', kind: 'candle', active: true }]);
    expect(model.chart.records[0]).toMatchObject({ time: '1985-01-01', open: 800, high: 800, low: 800, close: 800, volume: 0, turnover: 0, ma7: null, ma25: null, ma99: null });
    expect(model.chart.sourceNote).toContain('不是真实盘中高低');
    expect(model.selector).toMatchObject({ activeTab: 'stocks', totalInTab: 1, matched: 1, sortKey: 'name', sortDir: 'asc' });
    expect(model.selector.tabs).toEqual([{ id: 'stocks', label: '股票', active: true }]);
    expect(model.selector.items).toHaveLength(1);
    expect(model.selector.items[0]).toMatchObject({ key: '8058', code: '8058', name: '三菱商事', price: 800, unit: '日元/股', changeBp: 0 });
    expect(model.ticker).toHaveLength(1);
    expect(model.news.empty).toBe(true);

    const html = G2.render.app(state, '', 'overview', model.ui);
    for (const text of [
      '三菱商事', '8058', '综合商社', '日元/股', '固定参考路径（模拟）· 新引擎',
      '结算下一月', '月线', '结算价月线', '开收区间', '不是真实盘中高低', '五池库存（股）', '年利率',
      'data-engine-source-note', 'data-engine-v2-badge',
    ]) {
      expect(html, text).toContain(text);
    }
    expect(html).not.toContain('15分钟');
    expect(html).not.toContain('数据来源：旧行情');
    expect(html).not.toContain('土地账面');

    // v2 non-overview routes are honest placeholders, never legacy ledgers.
    for (const view of ['assets', 'stocks', 'land', 'loans']) {
      const route = G2.render.app(state, '', view, model.ui);
      expect(route, view).toContain('该页将在下一阶段接入新引擎');
      expect(route, view).not.toContain('借新还息');
      expect(route, view).not.toContain('查看股票');
      expect(route, view).not.toContain('土地账面');
    }

    // Building the provider/view model never mutates the engine state.
    expect(JSON.stringify(state)).toBe(before);
  });

  test('v2 data follows getView/dispatch: buy, settle, month bars, events and numbers in 万元', () => {
    const SRC = G2.overviewSource;
    const O = G2.overview;
    let state = newV2State();

    const bought = EngineV2.dispatch(
      state,
      { type: 'BuyStock', qty: 1000, commandId: 'buy-1', expectedRevision: state.revision },
      state.revision,
    );
    expect(bought.ok).toBe(true);
    state = bought.state;
    const viewAfterBuy = EngineV2.getView(state);
    expect(viewAfterBuy.priceYen).toBe(802);
    expect(viewAfterBuy.cashYen).toBe(2_197_117);
    expect(viewAfterBuy.positionQty).toBe(1000);
    expect(viewAfterBuy.netWorthYen).toBe(2_999_117);

    const barsAfterBuy = SRC.getSeries(state, '8058', '1M');
    expect(barsAfterBuy.available).toBe(true);
    expect(barsAfterBuy.count).toBe(1);
    expect(barsAfterBuy.bars[0]).toMatchObject({
      time: '1985-01-01', open: 800, high: 802, low: 800, close: 802, volume: 0, turnover: 0, settled: false,
    });
    // High/low are strictly the open/close interval, never intraday claims.
    expect(barsAfterBuy.bars[0].high).toBe(Math.max(barsAfterBuy.bars[0].open, barsAfterBuy.bars[0].close));
    expect(barsAfterBuy.bars[0].low).toBe(Math.min(barsAfterBuy.bars[0].open, barsAfterBuy.bars[0].close));
    expect(SRC.getAssetSummary(state, '8058').month).toMatchObject({
      open: 800, high: 802, low: 800, close: 802, change: 2, changeBp: 25, officialChangeBp: 25, volume: null, turnover: null,
    });
    expect(SRC.getAccount(state).cash).toBeCloseTo(2_197_117 / 10000, 8);
    expect(SRC.getAccount(state).cash).toBe(219.7117);
    expect(SRC.getAccount(state).equity).toBe(299.9117);
    expect(SRC.getAccount(state).debt).toBe(0);
    expect(SRC.getAccount(state).availableBorrow).toBe(38.496);
    expect(SRC.getTicker(state)[0]).toMatchObject({ value: 802, changeBp: 25, tone: 'up' });
    expect(SRC.getNews(state)).toHaveLength(1);
    expect(SRC.getNews(state)[0]).toMatchObject({ read: true, readOnly: true, engine: 'v2', eventType: 'TradeFilled' });

    const beforeMonth = JSON.stringify(state);
    state = advance(state, 'month-1');
    const viewAfterMonth = EngineV2.getView(state);
    expect(state.monthIndex).toBe(1);
    expect(state.revision).toBe(2);
    expect(state.monthReports).toHaveLength(1);
    expect(viewAfterMonth.monthLabel).toBe('1985-02');

    const seriesAfter = SRC.getSeries(state, '8058', '1M');
    expect(seriesAfter.count).toBe(2);
    expect(seriesAfter.bars).toHaveLength(2);
    const firstClose = state.monthReports[0].closingPriceYen;
    expect(seriesAfter.bars[0]).toMatchObject({
      time: '1985-01-01', open: 800, high: Math.max(800, firstClose), low: Math.min(800, firstClose),
      close: firstClose, volume: 0, turnover: 0, settled: true,
    });
    expect(seriesAfter.bars[1]).toMatchObject({
      time: '1985-02-01', open: state.monthReports[0].closingPriceYen, close: viewAfterMonth.priceYen, volume: 0, turnover: 0, settled: false,
    });
    expect(seriesAfter.bars[1].high).toBe(Math.max(seriesAfter.bars[1].open, seriesAfter.bars[1].close));
    expect(seriesAfter.bars[1].low).toBe(Math.min(seriesAfter.bars[1].open, seriesAfter.bars[1].close));
    expect(seriesAfter.bars[1].high).not.toBeUndefined();

    const accountAfter = SRC.getAccount(state);
    expect(accountAfter.cash).toBe(viewAfterMonth.cashYen / 10000);
    expect(accountAfter.equity).toBe(viewAfterMonth.netWorthYen / 10000);
    expect(accountAfter.debt).toBe(viewAfterMonth.poolDebtYen / 10000);
    expect(accountAfter.availableBorrow).toBe(viewAfterMonth.availableBorrowingYen / 10000);
    expect(accountAfter.collateralCapacity).toBe(viewAfterMonth.poolCapacityYen / 10000);

    const statsAfter = SRC.getStats(state, '8058', '1M');
    expect(statsAfter.available).toBe(true);
    expect(statsAfter.current).toBe(viewAfterMonth.priceYen);
    expect(statsAfter.monthVolume).toBeNull();
    expect(statsAfter.monthTurnover).toBeNull();
    expect(SRC.getMonthly(state, '8058').bars).toHaveLength(2);

    const ma = SRC.getIndicators(state, '8058', '1M').ma;
    expect(ma.ma7).toHaveLength(2);
    expect(ma.ma7).toEqual([null, null]);
    expect(ma.ma25).toEqual([null, null]);
    expect(ma.ma99).toEqual([null, null]);

    const news = SRC.getNews(state);
    expect(news.length).toBeGreaterThan(0);
    expect(news.every((item: any) => item.read === true && item.readOnly === true && item.title.startsWith('引擎事件 · '))).toBe(true);
    expect(news.some((item: any) => item.eventType === 'MonthClosed' && item.title.includes('月度结算') && item.text.includes('[MonthClosed]'))).toBe(true);
    expect(news.some((item: any) => item.eventType === 'TradeFilled' && item.title.includes('成交'))).toBe(true);
    // Newest journal event first (MonthClosed is the last event appended by the month close).
    expect(news[0].eventType).toBe('MonthClosed');
    expect(news[0].at).toBe(1);
    expect(news[0].order).toBeGreaterThan(news[news.length - 1].order);

    const model = O.buildModel(state, O.defaultUi(state));
    expect(model.header).toMatchObject({ round: 2, turns: 48, monthLabel: '1985-02', historyCount: 1, engineV2: true });
    expect(model.header.status).toEqual({ key: 'running', label: '进行中' });
    expect(model.chart.count).toBe(2);
    expect(model.chart.engineV2).toBe(true);
    expect(model.chart.records[0].close).toBe(state.monthReports[0].closingPriceYen);
    expect(model.chart.records[1].close).toBe(viewAfterMonth.priceYen);
    expect(model.chart.records[0].ma7).toBeNull();
    expect(model.chart.records[1].ma7).toBeNull();
    expect(model.chart.latest.close).toBe(viewAfterMonth.priceYen);
    expect(model.chart.visibleCount).toBe(48);
    expect(model.chart.periods).toHaveLength(1);
    expect(model.news.total).toBe(news.length);
    expect(model.news.unreadCount).toBe(0);
    expect(model.news.expanded).toBe(false);
    expect(model.news.items.length).toBe(Math.min(3, news.length));
    expect(model.ticker).toHaveLength(1);
    expect(model.ticker[0].value).toBe(viewAfterMonth.priceYen);
    expect(model.ui).toMatchObject({ selectedAsset: '8058', period: '1M', selectorTab: 'stocks' });
    expect(model.settlement.canSettle).toBe(true);
    expect(model.settlement.buttonLabel).toBe('结算下一月');
    expect(model.account.equity).toBe(viewAfterMonth.netWorthYen / 10000);
    expect(model.economy.groups.length).toBe(3);
    const marketGroup = model.economy.groups.find((group: any) => group.id === 'market');
    expect(marketGroup.metrics.find((metric: any) => metric.key === 'concentration').valueText).toBe('0.10%');
    expect(marketGroup.metrics.find((metric: any) => metric.key === 'volatility').valueText)
      .toBe((viewAfterMonth.volatilityBp / 100).toFixed(2) + '%');

    // A model build leaves the engine state byte-identical.
    const beforeModel = JSON.stringify(state);
    O.buildModel(state, O.defaultUi(state));
    expect(JSON.stringify(state)).toBe(beforeModel);
    expect(JSON.stringify(state)).not.toBe(beforeMonth);

    // Expanding news keeps the same read-only engine events (UI presentation only).
    const expanded = O.buildModel(state, { ...O.defaultUi(state), newsExpanded: true });
    expect(expanded.news.items.length).toBe(news.length);
    expect(expanded.news.unreadCount).toBe(0);
  });

  test('v2 ending state is HORIZON/DEFAULT/BANKRUPTCY-aware and renders an honest verdict', () => {
    const SRC = G2.overviewSource;
    const O = G2.overview;
    const shortConfig = JSON.parse(JSON.stringify(EngineV2.defaultPhase1Config));
    shortConfig.asset.referencePrices = [800, 820];
    let state = EngineV2.createGame(shortConfig);

    let result = EngineV2.dispatch(state, { type: 'AdvanceMonth', commandId: 'short-1', expectedRevision: 0 }, 0);
    expect(result.ok).toBe(true);
    state = result.state;
    expect(state.ended).toBe(false);
    result = EngineV2.dispatch(state, { type: 'AdvanceMonth', commandId: 'short-2', expectedRevision: state.revision }, state.revision);
    expect(result.ok).toBe(true);
    state = result.state;
    expect(state.ended).toBe(true);
    expect(state.endReason).toBe('HORIZON');
    expect(state.monthIndex).toBe(2);
    expect(state.monthReports).toHaveLength(2);

    const header = SRC.getHeader(state);
    expect(header).toMatchObject({ round: 2, turns: 2, monthLabel: '1985-02', ended: true, endReason: 'HORIZON', endReasonLabel: '存续期结束' });
    expect(header.status.key).toBe('survived');
    expect(SRC.getSettlement(state).canSettle).toBe(false);
    expect(SRC.getSeries(state, '8058', '1M').bars).toHaveLength(2);
    expect(SRC.getSeries(state, '8058', '1M').bars.every((bar: any) => bar.settled === true)).toBe(true);
    expect(SRC.getNews(state).some((item: any) => item.eventType === 'MonthClosed' && item.text.includes('HORIZON'))).toBe(true);

    const model = O.buildModel(state, O.defaultUi(state));
    expect(model.header.status.key).toBe('survived');
    expect(model.settlement.canSettle).toBe(false);
    expect(model.chart.count).toBe(2);
    const html = G2.render.app(state, '', 'overview', model.ui);
    expect(html).toContain('HORIZON');
    expect(html).toContain('存续期结束');
    expect(html).toContain('本局结束');
    expect(html).toContain('重新开始');
    expect(html).toContain('data-engine-v2-ended');
    expect(html).not.toContain('data-action="settleTurn"');

    // After the game ended the engine refuses further commands and leaves state untouched.
    const over = EngineV2.dispatch(state, { type: 'AdvanceMonth', commandId: 'short-3', expectedRevision: state.revision }, state.revision);
    expect(over.ok).toBe(false);
    expect(over.error.code).toBe('GAME_OVER');
    expect(over.state).toBe(state);
  });
});

describe('legacy default path stays the default and unchanged', () => {
  test('no-param / legacy mode keeps Game.marketData, 22 assets, seven periods, 15m/index defaults and old engines', () => {
    const GL = legacy.Game;
    const SRC = GL.overviewSource;
    const O = GL.overview;
    expect(GL.main.getEngineMode()).toBe('legacy');
    expect(SRC.isV2State(GL.main.getState())).toBe(false);
    expect(SRC.describe().provider).toBe('Game.marketData');
    expect(SRC.describe().readOnly).toBe(true);
    expect(SRC.getPeriods().map((period: any) => period.id)).toEqual(['minute', '1s', '15m', '1h', '4h', '1d', '1w']);
    expect(SRC.getTabs()).toEqual([{ id: 'stocks', label: '股票' }, { id: 'land', label: '地产' }]);
    expect(SRC.getDefaultPeriod()).toBe('15m');
    expect(SRC.getTabs()).toHaveLength(2);

    const state = GL.state.initState(GL.balance.defaultSeed);
    expect(Array.isArray(state.metrics)).toBe(false);
    expect(state.metrics && typeof state.metrics === 'object').toBe(true);
    expect(SRC.getAssets(state)).toHaveLength(22);
    expect(SRC.getAsset(state, 'S-008')).toMatchObject({ name: '野村证券', sector: '证券', category: '上市股票' });
    expect(SRC.getAsset(state, 'L-001')).toMatchObject({ sector: '商业地产', category: '商业地块' });

    const ui = O.defaultUi();
    expect(ui).toMatchObject({ selectedAsset: 'index', selectorTab: 'stocks', period: '15m', sortKey: 'name', sortDir: 'asc' });
    expect(O.normalizeUi({ selectedAsset: 'not-real', selectorTab: 'land', period: 'nope', sortKey: 'bad', sortDir: 'sideways' }, state)).toMatchObject({
      selectedAsset: 'land-index', selectorTab: 'land', period: '15m', sortKey: 'name', sortDir: 'asc',
    });

    const model = O.buildModel(state, ui);
    expect(model.header).toMatchObject({ round: 1, turns: 72, monthLabel: '1985-01' });
    expect(model.header.engineV2).toBeUndefined();
    expect(model.account).toMatchObject({ equity: 1000, cash: 1000 });
    expect(model.chart).toMatchObject({ period: '15m', kind: 'candle', count: 640, engineV2: false });
    expect(model.chart.periods).toHaveLength(7);
    expect(model.chart.sourceNote).toContain('模拟行情');
    expect(model.selector.items).toHaveLength(13);
    expect(model.ticker).toHaveLength(22);
    expect(model.news.total).toBe(1);

    const html = GL.render.app(state, '', 'overview', ui);
    expect(html).toContain('股票综合指数');
    expect(html).toContain('15分钟');
    expect(html).toContain('结算下一回合');
    expect(html).toContain('data-tab="land"');
    expect(html).not.toContain('data-engine-v2-badge');
    expect(html).not.toContain('固定参考路径（模拟）· 新引擎');
    expect(html).not.toContain('该页将在下一阶段接入新引擎');
    expect(GL.main.getEngineMode()).toBe('legacy');

    // Routing is state-based too: a v2 state passed while the page mode is
    // legacy still goes through the v2 provider/renderer and never reads the
    // legacy ledger.
    const crossState = legacy.EngineV2.createGame(legacy.EngineV2.defaultPhase1Config);
    const crossModel = GL.overview.buildModel(crossState, {});
    expect(crossModel.header.engineV2).toBe(true);
    expect(crossModel.chart.period).toBe('1M');
    expect(crossModel.chart.periods).toHaveLength(1);
    expect(crossModel.assetHeader.identity).toMatchObject({ key: '8058', name: '三菱商事', sector: '综合商社' });
    expect(crossModel.selector.items).toHaveLength(1);
    const crossHtml = GL.render.app(crossState, '', 'overview', crossModel.ui);
    expect(crossHtml).toContain('三菱商事');
    expect(crossHtml).toContain('固定参考路径（模拟）· 新引擎');
    expect(crossHtml).not.toContain('股票综合指数');
    expect(GL.main.getEngineMode()).toBe('legacy');
  });
});
