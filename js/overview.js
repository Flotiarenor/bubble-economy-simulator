(function (G) {
  'use strict';

  // The overview is a pure view-model builder. Game.overviewSource is the only
  // read boundary: replacing that adapter (for the new engine) requires no
  // changes here, in render.js or in the chart layer.
  var SRC = G.overviewSource;
  var O = {};

  var ASSET_TABS = [
    { id: 'stocks', label: '股票' },
    { id: 'land', label: '地产' }
  ];
  var SORT_COLUMNS = [
    { key: 'name', label: '名称' },
    { key: 'price', label: '最新' },
    { key: 'change', label: '本月' }
  ];
  var DEFAULT_PERIOD = '15m';
  // Number of most-recent bars shown in the initial viewport. The full dataset
  // remains loaded on the series; this only controls the readable zoom window.
  var VISIBLE_BARS = {
    minute: 0, '1s': 120, '15m': 96, '1h': 96, '4h': 0, '1d': 110, '1w': 0
  };

  O.ASSET_TABS = ASSET_TABS.slice();

  // ---------------------------------------------------------------------------
  // Formatting helpers (pure)
  // ---------------------------------------------------------------------------

  function numberWithCommas(value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return String(value);
    var sign = value < 0 ? '-' : '';
    var parts = String(Math.abs(value)).split('.');
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return sign + parts.join('.');
  }

  function compactNumber(value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
    var abs = Math.abs(value);
    var sign = value < 0 ? '-' : '';
    if (abs >= 1e12) return sign + (abs / 1e12).toFixed(2) + 'T';
    if (abs >= 1e9) return sign + (abs / 1e9).toFixed(2) + 'B';
    if (abs >= 1e6) return sign + (abs / 1e6).toFixed(2) + 'M';
    if (abs >= 1e3) return sign + (abs / 1e3).toFixed(2) + 'K';
    return numberWithCommas(value);
  }

  function bpPercent(valueBp, digits) {
    if (typeof valueBp !== 'number' || !Number.isFinite(valueBp)) return '—';
    return (valueBp / 100).toFixed(typeof digits === 'number' ? digits : 1) + '%';
  }

  function signedBpPercent(valueBp, digits) {
    if (typeof valueBp !== 'number' || !Number.isFinite(valueBp)) return '—';
    var text = (Math.abs(valueBp) / 100).toFixed(typeof digits === 'number' ? digits : 2) + '%';
    if (valueBp > 0) return '+' + text;
    if (valueBp < 0) return '-' + text;
    return text;
  }

  function signedNumber(value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
    var clean = Math.round(value * 1000) / 1000;
    if (Object.is(clean, -0)) clean = 0;
    if (clean > 0) return '+' + numberWithCommas(clean);
    return numberWithCommas(clean);
  }

  function bpTone(valueBp) {
    if (typeof valueBp !== 'number' || !Number.isFinite(valueBp) || valueBp === 0) return 'flat';
    return valueBp > 0 ? 'up' : 'down';
  }

  function round2(value) {
    return Math.round(value * 100) / 100;
  }

  function pad2(value) {
    return value < 10 ? '0' + value : '' + value;
  }

  O.formatTime = function (time, periodId) {
    if (typeof time === 'string') return time;
    if (time && typeof time === 'object' && typeof time.year === 'number') {
      return time.year + '-' + pad2(time.month || 1) + '-' + pad2(time.day || 1);
    }
    if (typeof time === 'number') {
      var d = new Date(time * 1000);
      var date = d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
      var hm = pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes());
      if (periodId === '1s') return hm + ':' + pad2(d.getUTCSeconds());
      if (periodId === 'minute') return hm;
      return date + ' ' + hm;
    }
    return '';
  };

  O.formatNumber = numberWithCommas;
  O.formatCompact = compactNumber;
  O.formatBpPercent = bpPercent;
  O.formatSignedBpPercent = signedBpPercent;
  O.formatSignedNumber = signedNumber;
  O.bpTone = bpTone;

  // ---------------------------------------------------------------------------
  // Read-only asset catalogue through Game.overviewSource
  // ---------------------------------------------------------------------------

  O.resolveAsset = function (state, key) {
    return SRC.getAsset(state, key);
  };

  O.hasAsset = function (state, key) {
    return !!SRC.getAsset(state, key);
  };

  O.groupOf = function (state, key) {
    var asset = SRC.getAsset(state, key);
    return asset ? asset.group : null;
  };

  O.getPeriods = function (state) {
    return SRC.getPeriods(state);
  };

  O.getTabs = function (state) {
    return SRC.getTabs ? SRC.getTabs(state) : ASSET_TABS.slice();
  };

  O.defaultAsset = function (state, tab) {
    if (SRC.getDefaultAsset) return SRC.getDefaultAsset(state, tab);
    return tab === 'land' ? 'land-index' : 'index';
  };

  function defaultPeriod(state) {
    return SRC.getDefaultPeriod ? SRC.getDefaultPeriod(state) : DEFAULT_PERIOD;
  }

  O.getSeries = function (state, assetKey, periodId) {
    return SRC.getSeries(state, assetKey, periodId);
  };

  O.buildAccount = function (state) {
    return SRC.getAccount(state);
  };

  function findGroupAssets(state, group) {
    return SRC.getAssets(state).filter(function (asset) { return asset.group === group; });
  }

  // ---------------------------------------------------------------------------
  // UI state: presentation-only, never written into game state or save files.
  // ---------------------------------------------------------------------------

  O.defaultUi = function (state) {
    var tabs = O.getTabs(state);
    var tab = tabs.length ? tabs[0].id : 'stocks';
    return {
      selectedAsset: O.defaultAsset(state, tab),
      selectorTab: tab,
      period: defaultPeriod(state),
      query: '',
      sortKey: 'name',
      sortDir: 'asc',
      newsExpanded: false
    };
  };

  function normalizePeriod(period, state) {
    var periods = SRC.getPeriods(state);
    for (var i = 0; i < periods.length; i++) {
      if (periods[i].id === period) return period;
    }
    return defaultPeriod(state);
  }

  O.normalizeUi = function (ui, state) {
    ui = ui || {};
    var tabs = O.getTabs(state);
    var tab = ui.selectorTab;
    var tabValid = false;
    for (var t = 0; t < tabs.length; t++) {
      if (tabs[t].id === tab) tabValid = true;
    }
    if (!tabValid) tab = tabs.length ? tabs[0].id : 'stocks';
    var out = {
      selectedAsset: ui.selectedAsset,
      selectorTab: tab,
      period: normalizePeriod(ui.period, state),
      query: typeof ui.query === 'string' ? ui.query.slice(0, 80) : '',
      sortKey: 'name',
      sortDir: ui.sortDir === 'desc' ? 'desc' : 'asc',
      newsExpanded: ui.newsExpanded === true
    };
    for (var i = 0; i < SORT_COLUMNS.length; i++) {
      if (SORT_COLUMNS[i].key === ui.sortKey) out.sortKey = ui.sortKey;
    }
    if (!O.hasAsset(state, out.selectedAsset)) {
      out.selectedAsset = O.defaultAsset(state, out.selectorTab);
    }
    out.selectorTab = O.groupOf(state, out.selectedAsset) || out.selectorTab;
    return out;
  };

  // ---------------------------------------------------------------------------
  // Watchlist: tab-scoped search + sortable columns
  // ---------------------------------------------------------------------------

  function buildSelectorItems(state, ui) {
    var assets = findGroupAssets(state, ui.selectorTab);
    var order = 0;
    var rows = [];
    for (var i = 0; i < assets.length; i++) {
      var asset = assets[i];
      var summary = SRC.getAssetSummary(state, asset.key);
      if (!summary) continue;
      rows.push({
        rowOrder: order++,
        key: asset.key,
        group: asset.group,
        code: asset.code,
        ticker: asset.ticker || '',
        name: asset.name,
        sector: asset.sector,
        category: asset.category,
        sectorTone: asset.sectorTone,
        avatar: asset.avatar,
        price: summary.current,
        unit: summary.unit,
        changeBp: summary.month.officialChangeBp,
        tone: bpTone(summary.month.officialChangeBp),
        selected: ui.selectedAsset === asset.key
      });
    }

    var totalInTab = rows.length;
    var query = ui.query.trim().toLowerCase();
    var filtered = rows.filter(function (row) {
      if (!query) return true;
      return row.code.toLowerCase().indexOf(query) >= 0
        || row.name.toLowerCase().indexOf(query) >= 0
        || (row.ticker && row.ticker.toLowerCase() === query);
    });

    var sortKey = ui.sortKey;
    var sortDir = ui.sortDir;
    filtered.sort(function (a, b) {
      var av = sortKey === 'name' ? a.name : (sortKey === 'price' ? a.price : a.changeBp);
      var bv = sortKey === 'name' ? b.name : (sortKey === 'price' ? b.price : b.changeBp);
      var aNull = av == null;
      var bNull = bv == null;
      if (aNull && bNull) return a.rowOrder - b.rowOrder;
      if (aNull) return 1;
      if (bNull) return -1;
      var cmp;
      if (sortKey === 'name') cmp = a.name.localeCompare(b.name, 'zh-CN');
      else cmp = av - bv;
      if (cmp === 0) return a.rowOrder - b.rowOrder;
      return sortDir === 'asc' ? cmp : -cmp;
    });

    var items = filtered.map(function (row) {
      var out = {};
      for (var key in row) {
        if (Object.prototype.hasOwnProperty.call(row, key) && key !== 'rowOrder') out[key] = row[key];
      }
      return out;
    });

    var columns = SORT_COLUMNS.map(function (col) {
      var active = col.key === sortKey;
      return {
        key: col.key,
        label: col.label,
        active: active,
        dir: active ? sortDir : null,
        arrow: active ? (sortDir === 'asc' ? '↑' : '↓') : '↕',
        ariaSort: active ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none',
        ariaLabel: active
          ? '按' + col.label + '排序，当前' + (sortDir === 'asc' ? '升序' : '降序')
          : '按' + col.label + '排序'
      };
    });

    return {
      assets: assets,
      items: items,
      totalInTab: totalInTab,
      matched: items.length,
      query: ui.query,
      hasQuery: query.length > 0,
      empty: items.length === 0,
      emptyText: query ? '没有匹配“' + ui.query.trim() + '”的资产' : '暂无可展示资产',
      sortKey: sortKey,
      sortDir: sortDir,
      columns: columns,
      summary: query
        ? '显示 ' + items.length + ' / ' + totalInTab + ' 项'
        : '共 ' + totalInTab + ' 项'
    };
  }

  function buildTicker(state, ui) {
    return SRC.getTicker(state).map(function (item) {
      return {
        key: item.key,
        code: item.code,
        ticker: item.ticker,
        name: item.name,
        label: item.code,
        title: item.code + ' · ' + item.name,
        value: item.value,
        unit: item.unit,
        changeBp: item.changeBp,
        tone: item.tone,
        selected: ui.selectedAsset === item.key
      };
    });
  }

  // ---------------------------------------------------------------------------
  // Chart terminal data: candles/intraday, MA7/25/99, volume, hover records
  // ---------------------------------------------------------------------------

  function buildChartRecords(raw, indicators, stats) {
    var records = [];
    var i;
    if (raw.kind === 'intraday') {
      var points = raw.points || [];
      var prevClose = stats.available && typeof stats.previousClose === 'number'
        ? stats.previousClose : (points[0] ? points[0].open : null);
      for (i = 0; i < points.length; i++) {
        var p = points[i];
        var base = prevClose || p.open || p.price;
        var ch = base ? Math.round((p.price - base) * 10000 / base) : 0;
        records.push({
          time: p.time,
          price: p.price,
          avgPrice: p.avgPrice,
          open: p.open,
          high: p.high,
          low: p.low,
          volume: p.volume,
          turnover: p.turnover,
          change: round2(p.price - base),
          changeBp: ch,
          tone: bpTone(ch),
          volumeTone: p.price >= p.open ? 'up' : 'down'
        });
      }
      return records;
    }

    var bars = raw.bars || [];
    var ma = indicators && indicators.available ? indicators.ma : null;
    for (i = 0; i < bars.length; i++) {
      var b = bars[i];
      var prev = i > 0 ? bars[i - 1].close : b.open;
      var denom = prev || b.open;
      var change = round2(b.close - prev);
      var changeBp = denom ? Math.round(change * 10000 / denom) : 0;
      var amplitudeBp = denom ? Math.round((b.high - b.low) * 10000 / denom) : 0;
      var m7 = ma && ma.ma7 ? ma.ma7[i] : null;
      var m25 = ma && ma.ma25 ? ma.ma25[i] : null;
      var m99 = ma && ma.ma99 ? ma.ma99[i] : null;
      records.push({
        time: b.time,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: b.volume,
        turnover: b.turnover,
        change: change,
        changeBp: changeBp,
        amplitudeBp: amplitudeBp,
        ma7: m7 ? m7.value : null,
        ma25: m25 ? m25.value : null,
        ma99: m99 ? m99.value : null,
        tone: bpTone(changeBp),
        volumeTone: b.close >= b.open ? 'up' : 'down'
      });
    }
    return records;
  }

  function assetIdentity(asset) {
    return {
      key: asset.key,
      kind: asset.kind,
      group: asset.group,
      code: asset.code,
      ticker: asset.ticker || '',
      name: asset.name,
      subtitle: asset.subtitle,
      sector: asset.sector,
      category: asset.category,
      sectorTone: asset.sectorTone,
      avatar: asset.avatar,
      unit: asset.unit
    };
  }

  function buildAssetHeader(state, asset) {
    var summary = SRC.getAssetSummary(state, asset.key);
    var month = summary.month;
    var engineV2 = summary.engineV2 === true;
    var changeText = month.changeBp == null
      ? '—'
      : signedNumber(month.change) + ' (' + signedBpPercent(month.changeBp, 2) + ')';
    return {
      identity: assetIdentity(asset),
      value: summary.current,
      unit: summary.unit,
      monthLabel: month.label,
      engineV2: engineV2,
      monthChange: {
        amount: month.change,
        bp: month.changeBp,
        tone: bpTone(month.changeBp),
        text: changeText
      },
      stats: [
        { key: 'change', label: '本月涨跌', valueText: changeText, tone: bpTone(month.changeBp), title: engineV2 ? '上月末实际收盘为本月开盘（首月为参考起点）；当前月收盘为最新成交价' : '本月开收盘口径' },
        { key: 'high', label: engineV2 ? '开收区间高' : '本月最高', valueText: month.high == null ? '—' : numberWithCommas(month.high), tone: 'neutral', title: engineV2 ? 'max(开盘, 收盘)，不是真实盘中最高' : '' },
        { key: 'low', label: engineV2 ? '开收区间低' : '本月最低', valueText: month.low == null ? '—' : numberWithCommas(month.low), tone: 'neutral', title: engineV2 ? 'min(开盘, 收盘)，不是真实盘中最低' : '' },
        { key: 'volume', label: '本月成交量', valueText: compactNumber(month.volume), title: month.volume == null ? '新引擎 Phase 1 未提供全市场成交量' : numberWithCommas(month.volume), tone: 'neutral' },
        { key: 'turnover', label: '本月成交额', valueText: compactNumber(month.turnover), title: month.turnover == null ? '新引擎 Phase 1 未提供全市场成交额' : numberWithCommas(month.turnover), tone: 'neutral' }
      ]
    };
  }

  function buildChart(state, ui) {
    var asset = SRC.getAsset(state, ui.selectedAsset);
    var raw = SRC.getSeries(state, asset.key, ui.period);
    var indicators = SRC.getIndicators(state, asset.key, ui.period);
    var stats = SRC.getStats(state, asset.key, ui.period);
    var records = buildChartRecords(raw, indicators, stats);
    var periods = SRC.getPeriods(state);
    var activePeriod = null;
    var periodButtons = periods.map(function (p) {
      var active = p.id === ui.period;
      if (active) activePeriod = p;
      return { id: p.id, label: p.label, kind: p.kind, active: active };
    });
    var latest = records.length ? records[records.length - 1] : null;
    var empty = !raw.available || !records.length;
    return {
      selected: assetIdentity(asset),
      assetValue: stats.available ? stats.current : null,
      unit: asset.unit,
      period: ui.period,
      periodLabel: activePeriod ? activePeriod.label : ui.period,
      kind: raw.kind,
      periods: periodButtons,
      records: records,
      latest: latest,
      indicators: indicators,
      stats: stats,
      raw: raw,
      empty: empty,
      emptyTitle: empty ? '暂无行情数据' : '',
      emptyText: empty ? '当前周期没有可展示的行情，请切换周期或资产。' : '',
      count: records.length,
      visibleCount: SRC.getVisibleBars ? SRC.getVisibleBars(ui.period, state) : (VISIBLE_BARS[ui.period] || 0),
      projected: raw.projected === true,
      includesPrologue: raw.includesPrologue === true,
      settledMonths: raw.settledMonths,
      sourceNote: raw.sourceNote || (raw.engineMulti ? '' : '模拟行情 · 固定预热月 + 月线锚点投影'),
      badgeLabel: raw.badgeLabel || (raw.engineMulti ? '' : '模拟行情'),
      engineV2: raw.engineV2 === true,
      engineMulti: raw.engineMulti === true,
      signature: [
        asset.key, ui.period,
        typeof state.revision === 'number' ? state.revision : state.t,
        records.length,
        latest ? (latest.close != null ? latest.close : latest.price) : ''
      ].join('|')
    };
  }

  // ---------------------------------------------------------------------------
  // Economic panel: grouped real view data
  // ---------------------------------------------------------------------------

  function economicMetric(metric) {
    var valueText;
    if (metric.raw == null) {
      valueText = metric.emptyText || '—';
    } else if (metric.format === 'bp') {
      valueText = bpPercent(metric.raw, metric.digits);
    } else if (metric.format === 'signedBp') {
      valueText = signedBpPercent(metric.raw, metric.digits);
    } else {
      valueText = numberWithCommas(metric.raw);
    }
    return {
      key: metric.key,
      label: metric.label,
      valueText: valueText,
      barPct: metric.barPct,
      tone: metric.tone || 'neutral'
    };
  }

  function buildEconomy(state) {
    return {
      groups: SRC.getEconomic(state).map(function (group) {
        return {
          id: group.id,
          label: group.label,
          metrics: group.metrics.map(economicMetric)
        };
      })
    };
  }

  // ---------------------------------------------------------------------------
  // News / final model
  // ---------------------------------------------------------------------------

  function buildNews(state, ui) {
    var sorted = SRC.getNews(state).slice().sort(function (a, b) {
      if (b.at !== a.at) return b.at - a.at;
      var ao = typeof a.order === 'number' ? a.order : 0;
      var bo = typeof b.order === 'number' ? b.order : 0;
      if (bo !== ao) return bo - ao;
      return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
    });
    var items = sorted.map(function (item) {
      return {
        id: item.id,
        title: item.title,
        text: item.text,
        at: item.at,
        timeLabel: '第 ' + item.at + ' 月',
        read: item.read === true
      };
    });
    var unreadCount = 0;
    for (var i = 0; i < items.length; i++) if (!items[i].read) unreadCount += 1;
    var expanded = ui.newsExpanded === true;
    return {
      items: expanded ? items : items.slice(0, 3),
      total: items.length,
      unreadCount: unreadCount,
      expanded: expanded,
      hasMore: items.length > 3,
      canExpand: items.length > 3 || expanded,
      toggleLabel: expanded ? '收起' : '全部消息',
      empty: items.length === 0
    };
  }

  O.buildModel = function (state, ui) {
    var engineV2State = !!(SRC.isV2State && SRC.isV2State(state));
    var engineMultiState = !!(SRC.isMultiState && SRC.isMultiState(state));
    if (!state || (!engineV2State && !engineMultiState && (!state.metrics || !state.env))) {
      throw new Error('overview: invalid state');
    }
    var normalized = O.normalizeUi(ui, state);
    var asset = SRC.getAsset(state, normalized.selectedAsset);
    var selector = buildSelectorItems(state, normalized);
    var tabs = O.getTabs(state);
    return {
      header: SRC.getHeader(state),
      account: SRC.getAccount(state),
      settlement: SRC.getSettlement(state),
      economy: buildEconomy(state),
      assetHeader: buildAssetHeader(state, asset),
      selector: {
        tabs: tabs.map(function (tab) {
          return { id: tab.id, label: tab.label, active: tab.id === normalized.selectorTab };
        }),
        activeTab: normalized.selectorTab,
        items: selector.items,
        totalInTab: selector.totalInTab,
        matched: selector.matched,
        query: selector.query,
        hasQuery: selector.hasQuery,
        empty: selector.empty,
        emptyText: selector.emptyText,
        sortKey: selector.sortKey,
        sortDir: selector.sortDir,
        columns: selector.columns,
        summary: selector.summary
      },
      chart: buildChart(state, normalized),
      news: buildNews(state, normalized),
      ticker: buildTicker(state, normalized),
      ui: normalized
    };
  };

  G.overview = O;
})(window.Game = window.Game || {});
