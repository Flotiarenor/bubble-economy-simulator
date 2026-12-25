(function (G) {
  'use strict';

  // Read-only adapter for the overview. Everything the overview renders comes
  // through this object. The archived marketData projection is the current
  // provider; a future engine can replace this file without changing the chart,
  // renderer or UI state.
  var MD = G.marketData;
  var B = G.balance;
  var S = G.state;
  var SRC = {};

  var STOCK_SECTORS = {
    'S-001': '综合商社',
    'S-002': '银行',
    'S-003': '房地产',
    'S-004': '综合商社',
    'S-005': '综合商社',
    'S-006': '银行',
    'S-007': '银行',
    'S-008': '证券',
    'S-009': '证券',
    'S-010': '保险',
    'S-011': '钢铁',
    'S-012': '电子制造'
  };

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function enrichAsset(state, asset) {
    if (!asset) return null;
    var out = clone(asset);
    if (out.kind === 'stockIndex') {
      out.sector = '市场综合';
      out.category = '股票指数';
      out.sectorTone = 'index';
    } else if (out.kind === 'landIndex') {
      out.sector = '房地产';
      out.category = '地价指数';
      out.sectorTone = 'land';
    } else if (out.kind === 'stock') {
      out.sector = STOCK_SECTORS[out.key] || '上市企业';
      out.category = '上市股票';
      out.sectorTone = /银行|证券|保险/.test(out.sector) ? 'finance'
        : /商社|房地产/.test(out.sector) ? 'commerce' : 'industry';
    } else if (out.kind === 'land') {
      var def = G.assets && G.assets.get(out.key);
      out.sector = def ? def.kind + '地产' : '房地产';
      out.category = def ? def.kind + '地块' : '地块';
      out.sectorTone = 'land';
    } else {
      out.sector = '';
      out.category = '';
      out.sectorTone = 'neutral';
    }
    out.avatar = out.kind;
    return out;
  }

  SRC.getPeriods = function () {
    return MD.PERIODS.map(function (period) { return clone(period); });
  };

  SRC.getAssets = function (state) {
    return MD.getAssets(state).map(function (asset) { return enrichAsset(state, asset); });
  };

  SRC.getAsset = function (state, key) {
    return enrichAsset(state, MD.getAsset(state, key));
  };

  SRC.getSeries = function (state, key, periodId) {
    return MD.getSeries(state, key, periodId);
  };

  SRC.getIndicators = function (state, key, periodId) {
    return MD.getIndicators(state, key, periodId);
  };

  SRC.getStats = function (state, key, periodId) {
    return MD.getStats(state, key, periodId);
  };

  SRC.getMonthly = function (state, key) {
    return MD.getMonthly(state, key);
  };

  SRC.getPrologue = function (state, key) {
    return MD.getPrologue(state, key);
  };

  SRC.getHeader = function (state) {
    var round = state.env && state.env.round
      ? state.env.round
      : Math.min(state.t + 1, B.TURNS_MAX);
    var status;
    if (state.over) {
      status = state.flags.survived
        ? { key: 'survived', label: '终局' }
        : { key: 'bankrupt', label: '已破产' };
    } else if (state.flags.interestShort) {
      status = { key: 'paused', label: '付息待决' };
    } else {
      status = { key: 'running', label: '进行中' };
    }
    return {
      round: round,
      turns: B.TURNS_MAX,
      monthLabel: S.roundLabel(round),
      actName: B.act(round).name,
      status: status,
      historyCount: state.history.length
    };
  };

  SRC.getAccount = function (state) {
    var m = state.metrics;
    return {
      equity: m.equity,
      cash: state.cash,
      debt: state.debt.total,
      availableBorrow: m.availableBorrow,
      ltvBp: m.ltvBp,
      ltvLimitBp: m.ltvLimitBp
    };
  };

  SRC.getSettlement = function (state) {
    var m = state.metrics;
    var income = m.monthlyIncome;
    var interest = m.interestDue;
    var operatingCash = state.cash + income - interest;
    var shortDebtDue = Math.round(state.debt.total * state.debt.shortRatioBp / 10000);
    return {
      rent: m.rent,
      dividend: m.dividend,
      income: income,
      interestDue: interest,
      shortDebtDue: shortDebtDue,
      currentCash: state.cash,
      operatingCash: operatingCash,
      cashShort: operatingCash < 0,
      canSettle: !state.over && !state.flags.interestShort && state.t < B.TURNS_MAX,
      buttonLabel: '结算下一回合',
      note: '经营后现金未计入短债强制偿还与追保卖出'
    };
  };

  SRC.getNews = function (state) {
    return G.news && G.news.list ? G.news.list(state) : [];
  };

  SRC.getNewsList = SRC.getNews;

  SRC.getAssetSummary = function (state, key) {
    var asset = SRC.getAsset(state, key);
    if (!asset) return null;
    var monthly = MD.getMonthly(state, key);
    var dailyStats = MD.getStats(state, key, '1d');
    var lastMonth = monthly.available && monthly.bars.length
      ? monthly.bars[monthly.bars.length - 1]
      : null;
    var monthOpen = lastMonth ? lastMonth.open : null;
    var monthClose = lastMonth ? lastMonth.close : null;
    var monthHigh = lastMonth ? lastMonth.high : dailyStats.monthHigh;
    var monthLow = lastMonth ? lastMonth.low : dailyStats.monthLow;
    var change = monthOpen != null && monthClose != null ? monthClose - monthOpen : null;
    var changeBp = change != null && monthOpen
      ? Math.round(change * 10000 / monthOpen)
      : null;
    var officialMonthBp = null;
    var last = state.lastTurn;
    if (last) {
      if (asset.kind === 'stock') {
        var c = last.stockCandles && last.stockCandles[key];
        officialMonthBp = c && c.open ? Math.round((c.close - c.open) * 10000 / c.open) : null;
      } else if (asset.kind === 'stockIndex') {
        officialMonthBp = last.indexG;
      } else if (asset.kind === 'landIndex') {
        officialMonthBp = last.g;
      }
    } else if (monthly.available && monthly.prologue && monthly.prologue.available) {
      officialMonthBp = monthly.prologue.changeBp;
    }
    return {
      asset: asset,
      current: dailyStats.available ? dailyStats.current : monthClose,
      unit: asset.unit,
      month: {
        label: lastMonth ? (lastMonth.prologue ? '固定预热月' : '本月') : '本月',
        time: lastMonth ? lastMonth.time : null,
        projected: !!(lastMonth && lastMonth.prologue) || asset.kind === 'land',
        open: monthOpen,
        high: monthHigh,
        low: monthLow,
        close: monthClose,
        change: change,
        changeBp: changeBp,
        officialChangeBp: officialMonthBp,
        volume: dailyStats.monthVolume,
        turnover: dailyStats.monthTurnover
      },
      dailyStats: dailyStats
    };
  };

  SRC.getEconomic = function (state) {
    var env = state.env;
    var last = state.lastTurn;
    var landStats = MD.getStats(state, 'land-index', '1d');
    function bar(value, max) {
      if (typeof value !== 'number' || !Number.isFinite(value) || !max) return null;
      return Math.max(0, Math.min(100, Math.round(value * 100 / max)));
    }
    return [
      {
        id: 'funding',
        label: '资金面',
        metrics: [
          { key: 'rate', label: '月利率', raw: env.rateBp, format: 'bp', digits: 1, barPct: null, tone: 'neutral' },
          { key: 'newShort', label: '新增短债', raw: env.newBorrowShortBp, format: 'bp', digits: 1, barPct: bar(env.newBorrowShortBp, 10000), tone: 'gold' },
          { key: 'ltvLimit', label: '抵押率上限', raw: env.collateralRatioBp, format: 'bp', digits: 1, barPct: bar(env.collateralRatioBp, 10000), tone: 'gold' },
          { key: 'appraisal', label: '银行鉴定', raw: env.apprFactorBp, format: 'bp', digits: 1, barPct: null, tone: 'neutral' },
          { key: 'depth', label: '市场深度', raw: env.marketDepth, format: 'number', barPct: bar(env.marketDepth, 10000), tone: 'gold' },
          { key: 'liquidity', label: '流动性注入', raw: env.envLiquidityBp, format: 'signedBp', digits: 2, barPct: bar(Math.abs(env.envLiquidityBp), 200), tone: env.envLiquidityBp > 0 ? 'up' : (env.envLiquidityBp < 0 ? 'down' : 'neutral') }
        ]
      },
      {
        id: 'sentiment',
        label: '市场情绪',
        metrics: [
          { key: 'heat', label: '市场热度', raw: state.market.heat, format: 'number', barPct: bar(state.market.heat, B.heatCap), tone: state.market.heat > 0 ? 'gold' : 'neutral' },
          { key: 'gauge', label: '收购压力', raw: state.flags.acquisitionGauge, format: 'number', barPct: bar(state.flags.acquisitionGauge, B.gaugeCap), tone: 'gold' }
        ]
      },
      {
        id: 'performance',
        label: '本月表现',
        metrics: [
          { key: 'monthLand', label: '本月地价', raw: last ? last.g : null, format: 'signedBp', digits: 2, barPct: null, tone: last ? (last.g > 0 ? 'up' : (last.g < 0 ? 'down' : 'neutral')) : 'neutral', emptyText: '待结算' },
          { key: 'monthIndex', label: '本月指数', raw: last ? last.indexG : null, format: 'signedBp', digits: 2, barPct: null, tone: last ? (last.indexG > 0 ? 'up' : (last.indexG < 0 ? 'down' : 'neutral')) : 'neutral', emptyText: '待结算' },
          { key: 'stockIndex', label: '股票指数', raw: state.market.indexLevel, format: 'number', barPct: null, tone: 'neutral' },
          { key: 'landIndex', label: '地价指数', raw: landStats.available ? landStats.current : null, format: 'number', barPct: null, tone: 'neutral', emptyText: '—' }
        ]
      }
    ];
  };

  SRC.getTicker = function (state) {
    var assets = SRC.getAssets(state);
    var items = [];
    for (var i = 0; i < assets.length; i++) {
      var asset = assets[i];
      var summary = SRC.getAssetSummary(state, asset.key);
      if (!summary) continue;
      var monthlyBp = summary.month.changeBp;
      var changeBp = state.lastTurn || !summary.month.projected
        ? summary.month.officialChangeBp
        : monthlyBp;
      // At t=0 every asset uses its fixed prologue; after settlement parcels stay
      // neutral in the watchlist because the engine has no official per-parcel
      // monthly print. The chart itself is explicitly projected.
      if (!state.lastTurn) changeBp = summary.month.changeBp;
      items.push({
        key: asset.key,
        code: asset.code,
        ticker: asset.ticker || '',
        name: asset.name,
        value: summary.current,
        unit: summary.unit,
        changeBp: changeBp,
        tone: changeBp == null || changeBp === 0 ? 'flat' : (changeBp > 0 ? 'up' : 'down')
      });
    }
    return items;
  };

  SRC.getPlainStockSector = function (id) {
    return STOCK_SECTORS[id] || '上市企业';
  };

  SRC.describe = function () {
    return {
      provider: 'Game.marketData',
      readOnly: true,
      periods: MD.PERIOD_IDS.slice(),
      capabilities: clone(MD.capabilities)
    };
  };

  // ---------------------------------------------------------------------------
  // Engine v2 routing. Legacy stays the default; v2 is selected either by an
  // engine-v2 GameState (schemaVersion/monthIndex/market shape) or, for the few
  // state-less calls, by the page-level mode set from ?engine=v2.
  // ---------------------------------------------------------------------------

  // Legacy defaults used by the dynamic overview normalization.
  SRC.getTabs = function () {
    return [{ id: 'stocks', label: '股票' }, { id: 'land', label: '地产' }];
  };
  SRC.getDefaultAsset = function (state, tab) {
    return tab === 'land' ? 'land-index' : 'index';
  };
  SRC.getDefaultPeriod = function () {
    return '15m';
  };
  SRC.getVisibleBars = function (periodId) {
    var map = { minute: 0, '1s': 120, '15m': 96, '1h': 96, '4h': 0, '1d': 110, '1w': 0 };
    return map[periodId] || 0;
  };

  function v2Provider() {
    return G.overviewV2Source || null;
  }

  function multiProvider() {
    return G.overviewMultiSource || null;
  }

  function modeIsV2() {
    return !!(G.engineV2Mode && G.engineV2Mode.isActive());
  }

  function modeIsMulti() {
    return !!(G.engineV2Mode && typeof G.engineV2Mode.isMultiActive === 'function'
      && G.engineV2Mode.isMultiActive());
  }

  function isV2State(state) {
    if (G.engineV2Mode && typeof G.engineV2Mode.isV2State === 'function') {
      return G.engineV2Mode.isV2State(state);
    }
    return !!(state && state.schemaVersion === 1
      && typeof state.monthIndex === 'number'
      && typeof state.cashYen === 'number'
      && state.market && state.position && state.config
      && Array.isArray(state.contracts)
      && !state.metrics);
  }

  function isMultiState(state) {
    if (G.engineV2Mode && typeof G.engineV2Mode.isMultiState === 'function') {
      return G.engineV2Mode.isMultiState(state);
    }
    return !!(state && state.schemaVersion === 2
      && typeof state.turnIndex === 'number'
      && typeof state.cashYen === 'number'
      && state.scenario && state.markets && state.positions && state.land
      && Array.isArray(state.contracts)
      && !state.metrics);
  }

  function wrapProviderMethod(method, stateIndex) {
    var legacy = SRC[method];
    if (typeof legacy !== 'function') return;
    SRC[method] = function () {
      var multi = multiProvider();
      var v2 = v2Provider();
      var state = typeof stateIndex === 'number' ? arguments[stateIndex] : undefined;
      var useMulti = !!multi && typeof multi[method] === 'function'
        && (isMultiState(state) || ((state === undefined || state === null) && modeIsMulti()));
      if (useMulti) return multi[method].apply(multi, arguments);
      var useV2 = !!v2 && typeof v2[method] === 'function'
        && (isV2State(state) || ((state === undefined || state === null) && modeIsV2()));
      if (useV2) return v2[method].apply(v2, arguments);
      return legacy.apply(SRC, arguments);
    };
  }

  SRC.isV2State = isV2State;
  SRC.isEngineV2State = isV2State;
  SRC.isMultiState = isMultiState;

  wrapProviderMethod('getPeriods', 0);
  wrapProviderMethod('getAssets', 0);
  wrapProviderMethod('getAsset', 0);
  wrapProviderMethod('getSeries', 0);
  wrapProviderMethod('getIndicators', 0);
  wrapProviderMethod('getStats', 0);
  wrapProviderMethod('getMonthly', 0);
  wrapProviderMethod('getPrologue', 0);
  wrapProviderMethod('getHeader', 0);
  wrapProviderMethod('getAccount', 0);
  wrapProviderMethod('getSettlement', 0);
  wrapProviderMethod('getEconomic', 0);
  wrapProviderMethod('getNews', 0);
  wrapProviderMethod('getNewsList', 0);
  wrapProviderMethod('getAssetSummary', 0);
  wrapProviderMethod('getTicker', 0);
  wrapProviderMethod('getPlainStockSector');
  wrapProviderMethod('describe');
  wrapProviderMethod('getTabs', 0);
  wrapProviderMethod('getDefaultAsset', 0);
  wrapProviderMethod('getDefaultPeriod', 0);
  wrapProviderMethod('getVisibleBars', 1);

  G.overviewSource = SRC;
})(window.Game = window.Game || {});
