(function (G) {
  'use strict';

  // Read-only overview provider for the Phase 1 TypeScript engine. It exposes
  // the exact read boundary overview.js consumes and never touches legacy
  // state/marketData/news/actions. The only money unit conversion here is
  // display-only: yen -> 万元 for account/settlement fields. Prices stay 日元/股.
  var SRC = {};
  var PROVIDER = 'Game.engineV2';
  var ASSET_KEY = '8058';
  var ASSET_NAME = '三菱商事';
  var SECTOR = '综合商社';
  var PERIODS = [{ id: '1M', label: '月线', kind: 'candle' }];
  var PERIOD_IDS = ['1M'];
  var SOURCE_NOTE = '模拟行情 · 固定参考路径（非真实历史）｜结算价月线，高低为开收区间，不是真实盘中高低；'
    + '开=上月实际收盘（首月为参考起点），已结算月=引擎收盘，当前月=最新成交价；'
    + '成交量/额为引擎未提供字段，图内显示0（非全市场成交）';
  var TABS = [{ id: 'stocks', label: '股票' }];

  function engine() {
    if (typeof window !== 'undefined' && window.EngineV2) return window.EngineV2;
    return null;
  }

  function requireEngine() {
    var rt = engine();
    if (!rt) throw new Error('EngineV2 runtime 未加载');
    return rt;
  }

  function looksLikeV2(state) {
    return !!(state && typeof state === 'object'
      && state.schemaVersion === 1
      && typeof state.monthIndex === 'number'
      && typeof state.cashYen === 'number'
      && state.market && state.position && state.config
      && Array.isArray(state.contracts)
      && !state.metrics);
  }

  function isV2State(state) {
    if (G.engineV2Mode && typeof G.engineV2Mode.isV2State === 'function') {
      return G.engineV2Mode.isV2State(state);
    }
    return looksLikeV2(state);
  }

  function pad2(value) {
    return value < 10 ? '0' + value : '' + value;
  }

  function monthLabelFor(config, monthIndex) {
    var total = config.startingMonth.year * 12 + (config.startingMonth.month - 1) + monthIndex;
    var year = Math.floor(total / 12);
    var month = (total % 12) + 1;
    return year + '-' + pad2(month);
  }

  function monthTimeFor(config, monthIndex) {
    return monthLabelFor(config, monthIndex) + '-01';
  }

  // Display-only unit conversion: the engine stores integer yen; the accepted
  // v2 terminal account panels are labelled 万元. Four decimals keep 1 yen.
  function toWan(yen) {
    return Math.round((yen / 10000) * 10000) / 10000;
  }

  function groupDigits(value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
    var sign = value < 0 ? '-' : '';
    var parts = String(Math.abs(value)).split('.');
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return sign + parts.join('.');
  }

  function yen(value) {
    return '¥' + groupDigits(value);
  }

  function textOf(details, key) {
    var value = details[key];
    return value == null ? '' : String(value);
  }

  function numberOf(details, key) {
    var value = details[key];
    return typeof value === 'number' ? value : 0;
  }

  function assetDef() {
    return {
      key: ASSET_KEY,
      kind: 'stock',
      group: 'stocks',
      code: '8058',
      ticker: '8058',
      name: ASSET_NAME,
      subtitle: '三菱商事（8058）· 固定参考路径（模拟）/非真实历史',
      sector: SECTOR,
      category: '上市股票',
      sectorTone: 'commerce',
      avatar: 'stock',
      unit: '日元/股',
      engineV2: true,
      simulated: true
    };
  }

  function viewOf(state) {
    return requireEngine().getView(state);
  }

  // Monthly bars derive ONLY from engine output:
  //   - each closed month uses its monthReport.closingPriceYen as the close;
  //   - the live current month uses view.priceYen as the latest price;
  //   - open is the previous month's actual close (first month: reference start);
  //   - high/low are max/min(open, close) only - not real intraday highs/lows;
  //   - no market-wide volume/turnover exists in Phase 1, so bars carry 0 and
  //     the summary/notes display "—"/unavailable.
  function buildBars(state) {
    var rt = requireEngine();
    var view = rt.getView(state);
    var cfg = state.config;
    var refs = cfg.asset.referencePrices || [];
    var reports = state.monthReports || [];
    var count = reports.length + (state.ended ? 0 : 1);
    var bars = [];
    var start = typeof refs[0] === 'number' ? refs[0] : 1;
    for (var i = 0; i < count; i++) {
      var settled = i < reports.length;
      var close = settled ? reports[i].closingPriceYen : view.priceYen;
      var open = i === 0 ? start : reports[i - 1].closingPriceYen;
      var high = Math.max(open, close);
      var low = Math.min(open, close);
      var ref = settled ? reports[i].referencePriceYen : view.referencePriceYen;
      bars.push({
        time: monthTimeFor(cfg, i),
        monthIndex: i,
        monthLabel: monthLabelFor(cfg, i),
        open: open,
        high: high,
        low: low,
        close: close,
        volume: 0,
        turnover: 0,
        referenceClose: ref,
        settled: settled,
        engineV2: true
      });
    }
    return { bars: bars, view: view };
  }

  function movingAverage(bars, n) {
    var out = new Array(bars.length);
    var sum = 0;
    for (var i = 0; i < bars.length; i++) {
      sum += bars[i].close;
      if (i >= n) sum -= bars[i - n].close;
      out[i] = i >= n - 1
        ? { time: bars[i].time, value: Math.round(sum / n * 100) / 100 }
        : null;
    }
    return out;
  }

  SRC.isV2State = isV2State;
  SRC.PROVIDER = PROVIDER;

  SRC.getPeriods = function () {
    return PERIODS.map(function (period) { return { id: period.id, label: period.label, kind: period.kind }; });
  };

  SRC.getTabs = function () {
    return TABS.map(function (tab) { return { id: tab.id, label: tab.label }; });
  };

  SRC.getDefaultPeriod = function () {
    return '1M';
  };

  SRC.getDefaultAsset = function () {
    return ASSET_KEY;
  };

  SRC.getVisibleBars = function (periodId) {
    return periodId === '1M' ? 48 : 0;
  };

  SRC.getAssets = function (state) {
    if (state && !isV2State(state)) return [];
    return [assetDef()];
  };

  SRC.getAsset = function (state, key) {
    if (state && !isV2State(state)) return null;
    return key === ASSET_KEY ? assetDef() : null;
  };

  SRC.getSeries = function (state, key, periodId) {
    var pid = periodId || '1M';
    var settledMonths = isV2State(state) && state.monthReports ? state.monthReports.length : 0;
    var out = {
      assetKey: key,
      period: pid,
      label: pid === '1M' ? '月线' : pid,
      kind: 'candle',
      scope: 'engine-monthly-close-plus-live-mark',
      available: false,
      reason: null,
      projected: false,
      simulated: true,
      engine: 'v2',
      engineV2: true,
      includesPrologue: false,
      settledMonths: settledMonths,
      count: 0,
      bars: [],
      points: [],
      volumeAvailable: false,
      turnoverAvailable: false,
      sourceNote: SOURCE_NOTE
    };
    if (!isV2State(state)) { out.reason = 'invalid-state'; return out; }
    if (key !== ASSET_KEY) { out.reason = 'unknown-asset'; return out; }
    if (pid !== '1M') { out.reason = 'unsupported-period'; return out; }
    var data = buildBars(state);
    out.available = true;
    out.bars = data.bars;
    out.count = data.bars.length;
    out.current = data.view.priceYen;
    out.reference = data.view.referencePriceYen;
    out.latestSettledMonth = state.monthIndex;
    out.volumeAvailable = false;
    out.turnoverAvailable = false;
    return out;
  };

  SRC.getIndicators = function (state, key, periodId) {
    var pid = periodId || '1M';
    var s = SRC.getSeries(state, key, pid);
    var out = {
      assetKey: key,
      period: pid,
      label: pid === '1M' ? '月线' : pid,
      kind: 'candle',
      available: s.available,
      reason: s.reason,
      projected: false,
      settledMonths: s.settledMonths,
      includesPrologue: false,
      engineV2: true,
      count: 0,
      time: [],
      ma: { ma7: [], ma25: [], ma99: [] }
    };
    if (!s.available) return out;
    var times = [];
    for (var i = 0; i < s.bars.length; i++) times.push(s.bars[i].time);
    out.time = times;
    out.count = s.bars.length;
    out.ma.ma7 = movingAverage(s.bars, 7);
    out.ma.ma25 = movingAverage(s.bars, 25);
    out.ma.ma99 = movingAverage(s.bars, 99);
    return out;
  };

  SRC.getStats = function (state, key, periodId) {
    var pid = periodId || '1M';
    var s = SRC.getSeries(state, key, pid);
    var out = {
      assetKey: key,
      period: pid,
      label: pid === '1M' ? '月线' : pid,
      kind: 'candle',
      scope: 'engine-monthly-close-plus-live-mark',
      available: false,
      reason: s.reason,
      projected: false,
      settledMonths: s.settledMonths,
      includesPrologue: false,
      engineV2: true,
      current: null,
      previousClose: null,
      change: null,
      changePct: null,
      periodOpen: null,
      periodHigh: null,
      periodLow: null,
      periodChange: null,
      periodChangePct: null,
      volume: null,
      turnover: null,
      amplitudePct: null,
      barCount: 0,
      firstTime: null,
      lastTime: null,
      lastBarClose: null,
      monthHigh: null,
      monthLow: null,
      monthVolume: null,
      monthTurnover: null,
      volumeAvailable: false,
      turnoverAvailable: false,
      sourceNote: SOURCE_NOTE
    };
    if (!s.available) {
      if (isV2State(state) && key === ASSET_KEY) {
        try { out.current = viewOf(state).priceYen; } catch (_) {}
      }
      return out;
    }
    var bars = s.bars;
    var last = bars[bars.length - 1];
    var previous = bars.length >= 2 ? bars[bars.length - 2].close : last.open;
    var high = bars[0].high;
    var low = bars[0].low;
    for (var i = 0; i < bars.length; i++) {
      if (bars[i].high > high) high = bars[i].high;
      if (bars[i].low < low) low = bars[i].low;
    }
    var view = viewOf(state);
    out.available = true;
    out.current = view.priceYen;
    out.previousClose = previous;
    out.change = last.close - previous;
    out.changePct = previous ? Math.round((last.close - previous) * 10000 / previous) / 100 : null;
    out.periodOpen = bars[0].open;
    out.periodHigh = high;
    out.periodLow = low;
    out.periodChange = last.close - bars[0].open;
    out.periodChangePct = bars[0].open
      ? Math.round((last.close - bars[0].open) * 10000 / bars[0].open) / 100 : null;
    out.volume = 0;
    out.turnover = 0;
    out.amplitudePct = previous
      ? Math.round((high - low) * 10000 / previous) / 100 : null;
    out.barCount = bars.length;
    out.firstTime = bars[0].time;
    out.lastTime = last.time;
    out.lastBarClose = last.close;
    out.monthHigh = last.high;
    out.monthLow = last.low;
    out.monthVolume = null;
    out.monthTurnover = null;
    return out;
  };

  SRC.getMonthly = function (state, key) {
    var out = {
      assetKey: key,
      period: '1M',
      label: '月线',
      kind: 'monthly',
      available: false,
      reason: null,
      projected: false,
      prologueMonths: 0,
      prologueLabel: null,
      settledMonths: 0,
      includesPrologue: false,
      count: 0,
      asset: null,
      basis: 'engine-monthly-close-plus-live-mark',
      prologue: { available: false },
      bars: [],
      engineV2: true,
      volumeAvailable: false,
      turnoverAvailable: false,
      sourceNote: SOURCE_NOTE
    };
    if (!isV2State(state)) { out.reason = 'invalid-state'; return out; }
    if (key !== ASSET_KEY) { out.reason = 'unknown-asset'; return out; }
    var data = buildBars(state);
    out.available = true;
    out.asset = { key: ASSET_KEY, kind: 'stock', group: 'stocks', name: ASSET_NAME };
    out.settledMonths = state.monthReports.length;
    out.bars = data.bars;
    out.count = data.bars.length;
    out.current = data.view.priceYen;
    out.reference = data.view.referencePriceYen;
    return out;
  };

  SRC.getPrologue = function (state, key) {
    return {
      assetKey: key,
      monthIndex: null,
      label: '无预热月',
      title: '新引擎 Phase 1 没有固定预热月',
      available: false,
      reason: 'engine-phase1-no-prologue',
      projected: false,
      settled: false,
      open: null,
      high: null,
      low: null,
      close: null,
      changeBp: null,
      returnBp: null,
      firstDate: null,
      lastDate: null,
      tradingDays: 0,
      prologueMonths: 0,
      settledMonths: isV2State(state) && state.monthReports ? state.monthReports.length : 0,
      engineV2: true
    };
  };

  SRC.getAssetSummary = function (state, key) {
    var asset = SRC.getAsset(state, key);
    if (!asset) return null;
    var monthly = SRC.getMonthly(state, key);
    if (!monthly.available || monthly.bars.length === 0) return null;
    var bars = monthly.bars;
    var last = bars[bars.length - 1];
    var open = last.open;
    var close = last.close;
    var change = close - open;
    var changeBp = open ? Math.round(change * 10000 / open) : null;
    var stats = SRC.getStats(state, key, '1M');
    return {
      asset: asset,
      engineV2: true,
      current: monthly.current,
      unit: asset.unit,
      month: {
        label: '本月',
        time: last.time,
        monthLabel: last.monthLabel,
        settled: last.settled,
        projected: false,
        open: open,
        high: last.high,
        low: last.low,
        close: close,
        change: change,
        changeBp: changeBp,
        officialChangeBp: changeBp,
        volume: null,
        turnover: null,
        volumeAvailable: false,
        turnoverAvailable: false
      },
      dailyStats: stats,
      stats: stats,
      bars: bars,
      settledMonths: state.monthReports.length,
      sourceNote: SOURCE_NOTE
    };
  };

  SRC.getHeader = function (state) {
    var view = viewOf(state);
    var cfg = state.config;
    var turns = Array.isArray(cfg.asset.referencePrices) ? cfg.asset.referencePrices.length : 0;
    var round = Math.min(state.monthIndex + 1, turns || 1);
    var endReason = state.endReason || 'NONE';
    var status;
    if (state.ended) {
      if (endReason === 'HORIZON') status = { key: 'survived', label: '终局' };
      else if (endReason === 'BANKRUPTCY') status = { key: 'bankrupt', label: '已破产' };
      else status = { key: 'bankrupt', label: '已违约' };
    } else {
      status = { key: 'running', label: '进行中' };
    }
    var endReasonLabel = endReason === 'HORIZON' ? '存续期结束'
      : endReason === 'DEFAULT' ? '贷款违约'
        : endReason === 'BANKRUPTCY' ? '资不抵债（破产）' : '';
    return {
      round: round,
      turns: turns,
      monthLabel: view.monthLabel,
      actName: 'Phase 1 · 单资产',
      status: status,
      historyCount: state.monthReports.length,
      engine: 'v2',
      engineV2: true,
      phase: 'Phase 1',
      simulated: true,
      dataset: 'fixed-reference-simulated',
      datasetLabel: '固定参考路径（模拟）· 新引擎',
      ended: !!state.ended,
      endReason: endReason,
      endReasonLabel: endReasonLabel
    };
  };

  SRC.getAccount = function (state) {
    var view = viewOf(state);
    var cfg = state.config;
    return {
      engineV2: true,
      unit: '万元',
      equity: toWan(view.netWorthYen),
      cash: toWan(view.cashYen),
      debt: toWan(view.poolDebtYen),
      availableBorrow: toWan(view.availableBorrowingYen),
      collateralCapacity: toWan(view.poolCapacityYen),
      marketValue: toWan(view.marketValueYen),
      positionCost: toWan(view.positionCostYen),
      unpaidInterest: toWan(view.unpaidInterestYen),
      positionQty: view.positionQty,
      forcedSaleCount: view.forcedSaleCount,
      ltvBp: cfg.loan.ltvBp,
      ltvLimitBp: cfg.loan.ltvBp,
      discountBp: cfg.loan.discountBp,
      annualRateBp: cfg.loan.annualRateBp,
      termMonths: cfg.loan.termMonths
    };
  };

  SRC.getSettlement = function (state) {
    var view = viewOf(state);
    var maturedPrincipalYen = 0;
    for (var i = 0; i < view.contracts.length; i++) {
      var c = view.contracts[i];
      if (c.status === 'closed' || c.status === 'defaulted') continue;
      if (c.maturityMonthIndex <= state.monthIndex) maturedPrincipalYen += c.principalYen;
    }
    var unpaidWan = toWan(view.unpaidInterestYen);
    var maturedWan = toWan(maturedPrincipalYen);
    var cashWan = toWan(view.cashYen);
    var flow = [
      { key: 'rent', label: '租金收入', value: 0, sign: '', tone: 'neutral' },
      { key: 'dividend', label: '股息收入', value: 0, sign: '', tone: 'neutral' },
      { key: 'unpaid', label: '未付利息', value: unpaidWan, sign: unpaidWan > 0 ? '-' : '', tone: unpaidWan > 0 ? 'down' : 'neutral' },
      { key: 'matured', label: '到期应还本金', value: maturedWan, sign: '', tone: 'neutral' }
    ];
    return {
      engineV2: true,
      rent: 0,
      dividend: 0,
      income: 0,
      interestDue: unpaidWan,
      shortDebtDue: maturedWan,
      currentCash: cashWan,
      operatingCash: cashWan,
      cashShort: false,
      canSettle: !state.ended,
      buttonLabel: '结算下一月',
      note: '月末：五池重定价 → 计息 → 到期扣款 → 追保 / 强平；租金/股息新引擎未建模，按 0 显示',
      flow: flow,
      totalLabel: '可用借款',
      totalValue: toWan(view.availableBorrowingYen),
      totalTone: 'neutral',
      totalUnit: '万元'
    };
  };

  SRC.getEconomic = function (state) {
    var view = viewOf(state);
    var cfg = state.config;
    var m = cfg.market;
    function bar(value, max) {
      if (typeof value !== 'number' || !Number.isFinite(value) || !max) return null;
      return Math.max(0, Math.min(100, Math.round(value * 100 / max)));
    }
    var inv = state.market.inventories;
    return [
      {
        id: 'credit',
        label: '贷款条件',
        metrics: [
          { key: 'annualRate', label: '年利率', raw: cfg.loan.annualRateBp, format: 'bp', digits: 2, barPct: null, tone: 'neutral' },
          { key: 'monthlyRate', label: '月利率', raw: cfg.loan.annualRateBp / 12, format: 'bp', digits: 2, barPct: null, tone: 'neutral' },
          { key: 'discount', label: '抵押折扣', raw: cfg.loan.discountBp, format: 'bp', digits: 1, barPct: bar(cfg.loan.discountBp, 10000), tone: 'gold' },
          { key: 'ltv', label: 'LTV 上限', raw: cfg.loan.ltvBp, format: 'bp', digits: 1, barPct: bar(cfg.loan.ltvBp, 10000), tone: 'gold' },
          { key: 'term', label: '贷款期限（月）', raw: cfg.loan.termMonths, format: 'number', barPct: null, tone: 'neutral' }
        ]
      },
      {
        id: 'market',
        label: '本局市场状态',
        metrics: [
          { key: 'volatility', label: '实际波动率', raw: view.volatilityBp, format: 'bp', digits: 2, barPct: bar(view.volatilityBp, m.maxVolatilityBp), tone: view.volatilityBp > 0 ? 'gold' : 'neutral' },
          { key: 'concentration', label: '持仓集中度', raw: view.concentrationBp, format: 'bp', digits: 2, barPct: bar(view.concentrationBp, 10000), tone: 'neutral' },
          { key: 'halfSpread', label: '稳健半价差(bp)', raw: view.riskAverse.halfSpreadBp, format: 'number', barPct: bar(view.riskAverse.halfSpreadBp, m.riskAverse.maxHalfSpreadBp), tone: 'neutral' },
          { key: 'bidDepth', label: '有效买深(股)', raw: view.riskAverse.effectiveBidDepthShares, format: 'number', barPct: bar(view.riskAverse.effectiveBidDepthShares, m.riskAverse.bidDepthShares), tone: 'neutral' },
          { key: 'bidDepthFactor', label: '买深系数', raw: view.riskAverse.bidDepthFactorBp, format: 'bp', digits: 2, barPct: bar(view.riskAverse.bidDepthFactorBp, 10000), tone: 'neutral' }
        ]
      },
      {
        id: 'pools',
        label: '五池库存（股）',
        metrics: [
          { key: 'poolCore', label: '基准 core', raw: inv.core, format: 'number', barPct: null, tone: inv.core < 0 ? 'down' : 'neutral' },
          { key: 'poolTrend', label: '趋势 trend', raw: inv.trend, format: 'number', barPct: null, tone: inv.trend < 0 ? 'down' : 'neutral' },
          { key: 'poolValue', label: '价值 value', raw: inv.value, format: 'number', barPct: null, tone: inv.value < 0 ? 'down' : 'neutral' },
          { key: 'poolRiskAverse', label: '稳健 riskAverse', raw: inv.riskAverse, format: 'number', barPct: null, tone: inv.riskAverse < 0 ? 'down' : 'neutral' },
          { key: 'poolBackstop', label: '最后资本 backstop', raw: inv.backstop, format: 'number', barPct: null, tone: inv.backstop < 0 ? 'down' : 'neutral' }
        ]
      }
    ];
  };

  function eventSummary(event) {
    var d = event.details || {};
    var n = function (key) { return numberOf(d, key); };
    var s = function (key) { return textOf(d, key); };
    switch (event.type) {
      case 'TradeFilled':
        return {
          title: '成交',
          text: (s('side') === 'sell' ? '卖出' : '买入') + ' ' + groupDigits(n('qty'))
            + ' 股 · 均价 ' + yen(n('averagePriceYen')) + ' · 末价 ' + yen(n('finalPriceYen'))
            + ' · 净回款 ' + yen(n('netCashYen'))
        };
      case 'ForcedSaleFilled':
        return {
          title: '强制卖出',
          text: groupDigits(n('qty')) + ' 股 · 均价 ' + yen(n('averagePriceYen'))
            + ' · 强平费 ' + yen(n('forcedFeeYen')) + ' · 净回款 ' + yen(n('netCashYen'))
        };
      case 'MarginCall':
        return {
          title: '追保通知',
          text: '逾期本息 ' + yen(n('overdueYen')) + ' · 池缺口 ' + yen(n('gapYen'))
            + ' · 需补足 ' + yen(n('requiredYen')) + ' · 当时现金 ' + yen(n('cashYen'))
        };
      case 'CashCureApplied':
        return { title: '现金补足', text: '以现金提前偿还本金 ' + yen(n('amountYen')) };
      case 'InterestAccrued':
        return {
          title: '计提利息',
          text: s('contractId') + ' · 本金 ' + yen(n('principalYen'))
            + ' × 年利率 ' + (n('annualRateBp') / 100).toFixed(2) + '% → ' + yen(n('amountYen'))
        };
      case 'InterestPaid':
        return { title: '支付利息', text: s('contractId') + ' · ' + yen(n('amountYen')) };
      case 'InterestUnpaid':
        return { title: '利息逾期', text: s('contractId') + ' · 未付 ' + yen(n('unpaidInterestYen')) };
      case 'PrincipalPaid':
        return { title: '偿还本金', text: s('contractId') + ' · ' + yen(n('amountYen')) };
      case 'LoanOriginated':
        return {
          title: '新增贷款',
          text: s('contractId') + ' · 到账 ' + yen(n('amountYen'))
            + ' · 年利率 ' + (n('annualRateBp') / 100).toFixed(2) + '% · 期限 ' + n('termMonths') + ' 月'
        };
      case 'LoanRepaid':
        return {
          title: '主动还款',
          text: s('contractId') + ' · 还款 ' + yen(n('amountYen'))
            + '（利息 ' + yen(n('interestPaidYen')) + ' / 本金 ' + yen(n('principalPaidYen')) + '）'
        };
      case 'Default':
        return {
          title: '违约终局',
          text: '原因 ' + s('reason') + ' · 净资产 ' + yen(n('netWorthYen'))
            + ' · 池债务 ' + yen(n('poolDebtYen')) + ' / 能力 ' + yen(n('poolCapacityYen'))
        };
      case 'MonthCreditClosed':
        return {
          title: '信用月结',
          text: '本月强平 ' + n('forcedSalesThisMonth') + ' 次 · 池债务 ' + yen(n('poolDebtYen'))
            + ' / 能力 ' + yen(n('poolCapacityYen'))
        };
      case 'MonthClosed':
        return {
          title: '月度结算',
          text: s('monthLabel') + ' · 收盘 ' + yen(n('closingPriceYen'))
            + '（参考 ' + yen(n('referencePriceYen')) + '）· 现金 ' + yen(n('cashYen'))
            + ' · 净资产 ' + yen(n('netWorthYen')) + ' · 本月强平 ' + n('forcedSalesThisMonth') + ' 次'
            + (d.ended === true ? ' · 本局结束 ' + s('endReason') : '')
        };
      case 'MarketStepRefreshed':
        return {
          title: '市场步刷新',
          text: '参考 ' + yen(n('referencePriceYen')) + ' · 新价 ' + yen(n('priceYen'))
            + ' · 五池竞价成交 ' + groupDigits(n('volumeQty')) + ' 股 · 波动率 '
            + (n('volatilityBp') / 100).toFixed(2) + '%'
        };
      default:
        return {
          title: event.type || '引擎事件',
          text: Object.keys(d).slice(0, 4).map(function (key) { return key + '=' + d[key]; }).join(' · ')
        };
    }
  }

  SRC.getNews = function (state) {
    if (!isV2State(state)) return [];
    var journal = state.journal || [];
    var limit = 80;
    var start = Math.max(0, journal.length - limit);
    var out = [];
    for (var i = journal.length - 1; i >= start; i--) {
      var event = journal[i];
      var summary = eventSummary(event);
      out.push({
        id: 'V2-E-' + ('000000' + i).slice(-6),
        title: '引擎事件 · ' + summary.title,
        text: summary.text + ' [' + event.type + ']',
        at: typeof event.monthIndex === 'number' ? event.monthIndex + 1 : 1,
        order: i,
        read: true,
        readOnly: true,
        engine: 'v2',
        eventType: event.type
      });
    }
    return out;
  };

  SRC.getNewsList = SRC.getNews;

  SRC.getTicker = function (state) {
    var summary = SRC.getAssetSummary(state, ASSET_KEY);
    if (!summary) return [];
    var bp = summary.month.changeBp;
    return [{
      key: ASSET_KEY,
      code: '8058',
      ticker: '8058',
      name: ASSET_NAME,
      value: summary.current,
      unit: summary.unit,
      changeBp: bp,
      tone: bp == null || bp === 0 ? 'flat' : (bp > 0 ? 'up' : 'down'),
      engineV2: true,
      simulated: true
    }];
  };

  SRC.getPlainStockSector = function (id) {
    return id === ASSET_KEY ? SECTOR : '上市企业';
  };

  SRC.describe = function () {
    return {
      provider: PROVIDER,
      readOnly: true,
      periods: PERIOD_IDS.slice(),
      capabilities: {
        periods: PERIOD_IDS.slice(),
        monthly: true,
        volume: false,
        turnover: false,
        realHistory: false,
        prologue: false,
        multiAsset: false
      },
      engine: 'v2',
      phase: 'Phase 1',
      dataset: 'fixed-reference-simulated',
      datasetLabel: '固定参考路径（模拟）· 新引擎',
      nonRealHistory: true,
      sourceNote: SOURCE_NOTE
    };
  };

  G.overviewV2Source = SRC;
})(window.Game = window.Game || {});
