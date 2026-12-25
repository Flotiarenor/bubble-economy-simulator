(function (G) {
  'use strict';

  // Read-only overview provider for the multi-asset TypeScript engine
  // (src/engine/multi -> window.EngineMulti). It exposes the exact read
  // boundary overview.js consumes and never touches legacy state/marketData.
  // Money unit conversion (yen -> 万元) is display-only; engine truth stays yen.
  var SRC = {};
  var PROVIDER = 'Game.engineMulti';
  var PERIODS = [
    { id: '1d', label: '日线', kind: 'candle' },
    { id: '1w', label: '周线', kind: 'candle' },
    { id: '1M', label: '月线', kind: 'candle' }
  ];
  var PERIOD_IDS = ['1d', '1w', '1M'];
  var TABS = [
    { id: 'stocks', label: '股票' },
    { id: 'land', label: '地产' },
    { id: 'commodities', label: '大宗' },
    { id: 'fx', label: '外汇' },
    { id: 'credit', label: '信贷' }
  ];
  var SOURCE_NOTE = '真实历史前置行情（1984年起）+ 新引擎月度结算｜日/周线来自历史真实日频 OHLCV 聚合（仅展示，不参与撮合与追保），严格截断至当前游戏回合，不剧透未来';
  var MACRO_SOURCE_NOTE = '真实历史宏观/大宗/外汇月度数据（含1984年全年历史，仅展示，不参与交易与存档）｜按当前游戏回合逐步揭示，不剧透未来';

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

  function engine() {
    if (typeof window !== 'undefined' && window.EngineMulti) return window.EngineMulti;
    return null;
  }

  function requireEngine() {
    var rt = engine();
    if (!rt) throw new Error('EngineMulti runtime 未加载');
    return rt;
  }

  function isMultiState(state) {
    return !!(state && typeof state === 'object'
      && state.schemaVersion === 2
      && typeof state.turnIndex === 'number'
      && typeof state.cashYen === 'number'
      && state.scenario && state.markets && state.positions && state.land
      && Array.isArray(state.contracts)
      && !state.metrics);
  }

  function pad2(value) {
    return value < 10 ? '0' + value : '' + value;
  }

  function monthLabelFor(scenario, turnIndex) {
    var total = scenario.calendar.startYear * 12 + (scenario.calendar.startMonth - 1) + turnIndex;
    var year = Math.floor(total / 12);
    var month = (total % 12) + 1;
    return year + '-' + pad2(month);
  }

  function monthTimeFor(scenario, turnIndex) {
    return monthLabelFor(scenario, turnIndex) + '-01';
  }

  function toWan(yen) {
    return Math.round((yen / 10000) * 10000) / 10000;
  }

  function toWanInt(yen) {
    return Math.round(yen / 10000);
  }

  function groupDigits(value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
    var sign = value < 0 ? '-' : '';
    var parts = String(Math.abs(value)).split('.');
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return sign + parts.join('.');
  }

  var cachedViewState = null;
  var cachedViewRev = -1;
  var cachedViewResult = null;

  function viewOf(state) {
    if (state === cachedViewState && state.revision === cachedViewRev && cachedViewResult) {
      return cachedViewResult;
    }
    var view = requireEngine().getView(state);
    cachedViewState = state;
    cachedViewRev = state.revision;
    cachedViewResult = view;
    return view;
  }

  function computeLandIndexAt(scenario, landValuesById) {
    var parcels = scenario.landParcels || [];
    if (!parcels.length) return 10000;
    var sum = 0;
    for (var i = 0; i < parcels.length; i++) {
      var def = parcels[i];
      var base = def.initialValueYen > 0 ? def.initialValueYen : 1;
      var val = landValuesById[def.id];
      if (typeof val !== 'number') val = base;
      sum += Math.floor((10000 * val) / base);
    }
    return Math.floor(sum / parcels.length);
  }

  function currentLandIndex(state) {
    var map = {};
    var parcels = state.scenario.landParcels || [];
    for (var i = 0; i < parcels.length; i++) {
      var def = parcels[i];
      map[def.id] = state.land[def.id] ? state.land[def.id].marketValueYen : def.initialValueYen;
    }
    return computeLandIndexAt(state.scenario, map);
  }

  function reportLandIndex(state, report) {
    var map = {};
    var list = report.land || [];
    for (var i = 0; i < list.length; i++) {
      map[list[i].parcelId] = list[i].marketValueYen;
    }
    return computeLandIndexAt(state.scenario, map);
  }

  function sectorToneFor(sector) {
    if (/银行|证券|保险/.test(sector)) return 'finance';
    if (/商社|房地产/.test(sector)) return 'commerce';
    return 'industry';
  }

  function dailyMacroMetaList() {
    var pack = historyPack();
    return pack && Array.isArray(pack.dailyMacroMeta) ? pack.dailyMacroMeta : [];
  }

  function findDailyMacroRows(key) {
    var pack = historyPack();
    return pack && pack.dailyMacroSeries && Array.isArray(pack.dailyMacroSeries[key])
      ? pack.dailyMacroSeries[key]
      : null;
  }

  function isDailyMacroVisible(meta, state) {
    if (!meta || !meta.startYm) return true;
    var currentYm = monthLabelFor(state.scenario, Math.min(state.turnIndex, state.scenario.turns - 1));
    return currentYm >= meta.startYm;
  }

  function buildDailyMacroBars(state, key, periodId) {
    var rows = findDailyMacroRows(key);
    if (!rows || !rows.length) return null;
    var maxYm = maxSettledYmFor(state);
    var currentYm = monthLabelFor(state.scenario, Math.min(state.turnIndex, state.scenario.turns - 1));
    var daily = [];
    var firstCurrentRow = null;
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var d = r[0];
      var ym = d.slice(0, 7);
      if (ym <= maxYm) {
        var vol = r[5] || 0;
        daily.push({
          time: d,
          open: r[1],
          high: r[2],
          low: r[3],
          close: r[4],
          volume: vol,
          turnover: Math.round(vol * r[4]),
          settled: true,
          engineMulti: true,
          readOnlyMacro: true
        });
      } else if (!state.ended && ym === currentYm && !firstCurrentRow) {
        firstCurrentRow = r;
        break;
      } else if (ym > currentYm) {
        break;
      }
    }
    if (!state.ended && firstCurrentRow) {
      var prevC = daily.length ? daily[daily.length - 1].close : firstCurrentRow[1];
      daily.push({
        time: monthTimeFor(state.scenario, state.turnIndex),
        open: prevC,
        high: Math.max(prevC, firstCurrentRow[2]),
        low: Math.min(prevC, firstCurrentRow[3]),
        close: firstCurrentRow[4],
        volume: firstCurrentRow[5] || 0,
        turnover: Math.round((firstCurrentRow[5] || 0) * firstCurrentRow[4]),
        settled: false,
        engineMulti: true,
        readOnlyMacro: true
      });
    }
    if (!daily.length) return null;
    if (periodId === '1w') return aggregateBars(daily, mondayOf);
    if (periodId === '1M') return aggregateBars(daily, function (d) { return d.slice(0, 7) + '-01'; });
    return daily;
  }

  function macroSeriesList() {
    var pack = G.overviewMacroData;
    return pack && Array.isArray(pack.series) ? pack.series : [];
  }

  function findMacroSeries(key) {
    var list = macroSeriesList();
    for (var i = 0; i < list.length; i++) {
      if (list[i].key === key) return list[i];
    }
    return null;
  }

  function isAssetListed(asset, state) {
    var ipo = asset && typeof asset.ipoTurnIndex === 'number' ? asset.ipoTurnIndex : 0;
    var effectiveTurn = state.ended ? Math.max(0, state.turnIndex - 1) : state.turnIndex;
    return effectiveTurn >= ipo;
  }

  function findScenarioAsset(state, key) {
    var assets = (state.scenario && state.scenario.assets) || [];
    for (var i = 0; i < assets.length; i++) {
      if (assets[i].id === key) return assets[i];
    }
    return null;
  }

  function buildAssetList(state) {
    var scenario = state.scenario;
    var out = [];
    var assets = scenario.assets || [];
    var listedCount = 0;
    for (var c = 0; c < assets.length; c++) {
      if (isAssetListed(assets[c], state)) listedCount += 1;
    }

    var isReal = scenario.id === 'real-japan72-v1';
    out.push({
      key: 'index',
      kind: 'stockIndex',
      group: 'stocks',
      code: isReal ? 'N225' : 'INDEX',
      ticker: isReal ? 'N225' : 'INDEX',
      name: isReal ? '日经225' : '股票综合指数',
      subtitle: isReal ? '东京证券交易所核心蓝筹股指' : (listedCount + ' 只已上市标的按固定权重派生的综合指数'),
      sector: '市场综合',
      category: '股票指数',
      sectorTone: 'index',
      avatar: 'stockIndex',
      unit: '点',
      engineMulti: true,
      simulated: !isReal
    });

    for (var i = 0; i < assets.length; i++) {
      var a = assets[i];
      if (!isAssetListed(a, state)) continue;
      var sector = a.sector || STOCK_SECTORS[a.id] || '上市企业';
      out.push({
        key: a.id,
        kind: 'stock',
        group: 'stocks',
        code: a.id,
        ticker: a.ticker || a.id,
        name: a.name,
        subtitle: a.name + '（' + (a.ticker || a.id) + '）· 五池独立报价',
        sector: sector,
        category: '上市股票',
        sectorTone: sectorToneFor(sector),
        avatar: 'stock',
        unit: '日元/股',
        engineMulti: true,
        simulated: scenario.id !== 'real-japan72-v1'
      });
    }

    out.push({
      key: 'land-index',
      kind: 'landIndex',
      group: 'land',
      code: 'LAND',
      ticker: 'LAND',
      name: '地价综合指数',
      subtitle: '8 块东京核心地块按初始基准等权派生',
      sector: '房地产',
      category: '地价指数',
      sectorTone: 'land',
      avatar: 'landIndex',
      unit: '点',
      engineMulti: true,
      simulated: true
    });

    var parcels = scenario.landParcels || [];
    for (var j = 0; j < parcels.length; j++) {
      var p = parcels[j];
      out.push({
        key: p.id,
        kind: 'land',
        group: 'land',
        code: p.id,
        ticker: p.id,
        name: p.name,
        subtitle: p.name + ' · ' + p.kind + '地块（整块交易）',
        sector: p.kind + '地产',
        category: p.kind + '地块',
        sectorTone: 'land',
        avatar: 'land',
        unit: '万元',
        engineMulti: true,
        simulated: true
      });
    }

    // Live engine policy annual rate (credit tab, synced with loan origination & rollover rates)
    out.push({
      key: 'CR-POLICY',
      kind: 'credit',
      group: 'credit',
      code: 'POLICY',
      ticker: 'POLICY',
      name: '本局政策年利率',
      subtitle: '新借款与到期续借基准年率（与贷款页实时联动）',
      sector: '本局信贷',
      category: '借贷基准利率（实时联动）',
      sectorTone: 'finance',
      avatar: 'credit',
      unit: '% 年化',
      engineMulti: true,
      readOnlyMacro: false,
      simulated: true
    });

    // Read-only curated daily futures & FX reference series (visible once historically launched)
    var dailyMetas = dailyMacroMetaList();
    for (var dm = 0; dm < dailyMetas.length; dm++) {
      var dItem = dailyMetas[dm];
      if (!isDailyMacroVisible(dItem, state)) continue;
      out.push({
        key: dItem.key,
        kind: dItem.kind,
        group: dItem.group,
        code: dItem.code,
        ticker: dItem.ticker || dItem.code,
        name: dItem.name,
        subtitle: dItem.name + ' · ' + dItem.category,
        sector: dItem.sector,
        category: dItem.category,
        sectorTone: dItem.sectorTone || 'neutral',
        avatar: dItem.kind,
        unit: dItem.unit,
        engineMulti: true,
        readOnlyMacro: true,
        simulated: false
      });
    }

    // Read-only curated monthly macro/commodity reference series
    var macroList = macroSeriesList();
    for (var k = 0; k < macroList.length; k++) {
      var m = macroList[k];
      out.push({
        key: m.key,
        kind: m.kind,
        group: m.group,
        code: m.code,
        ticker: m.ticker || m.code,
        name: m.name,
        subtitle: m.name + ' · ' + m.source,
        sector: m.sector,
        category: m.category,
        sectorTone: m.sectorTone || 'neutral',
        avatar: m.kind,
        unit: m.unit,
        engineMulti: true,
        readOnlyMacro: true,
        simulated: false
      });
    }

    return out;
  }

  function findAsset(state, key) {
    var list = buildAssetList(state);
    for (var i = 0; i < list.length; i++) {
      if (list[i].key === key) return list[i];
    }
    return null;
  }

  function initialValueForKey(state, key) {
    if (key === 'index') return 10000;
    if (key === 'land-index') return 10000;
    var assets = state.scenario.assets || [];
    for (var i = 0; i < assets.length; i++) {
      if (assets[i].id === key) return assets[i].initialReferencePriceYen;
    }
    var parcels = state.scenario.landParcels || [];
    for (var j = 0; j < parcels.length; j++) {
      if (parcels[j].id === key) return toWan(parcels[j].initialValueYen);
    }
    return null;
  }

  function currentValueForKey(state, view, key) {
    if (key === 'index') return view.stockIndexPoints;
    if (key === 'land-index') return currentLandIndex(state);
    if (state.markets && state.markets[key]) return state.markets[key].priceYen;
    if (state.land && state.land[key]) return toWan(state.land[key].marketValueYen);
    return null;
  }

  function reportValueForKey(state, report, key) {
    if (key === 'index') return report.stockIndexPoints;
    if (key === 'land-index') return reportLandIndex(state, report);
    if (report.closingPricesYen && typeof report.closingPricesYen[key] === 'number') {
      return report.closingPricesYen[key];
    }
    var land = report.land || [];
    for (var i = 0; i < land.length; i++) {
      if (land[i].parcelId === key) return toWan(land[i].marketValueYen);
    }
    return null;
  }

  function historyPack() {
    var pack = G.overviewHistoryData;
    return pack && Array.isArray(pack.dates) && pack.equities ? pack : null;
  }

  function mondayOf(dateStr) {
    var parts = dateStr.split('-');
    var dt = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])));
    var day = dt.getUTCDay();
    var diff = day === 0 ? -6 : 1 - day;
    dt.setUTCDate(dt.getUTCDate() + diff);
    return dt.getUTCFullYear() + '-' + pad2(dt.getUTCMonth() + 1) + '-' + pad2(dt.getUTCDate());
  }

  function aggregateBars(dailyBars, keyFn) {
    var out = [];
    var current = null;
    for (var i = 0; i < dailyBars.length; i++) {
      var b = dailyBars[i];
      var bucketKey = keyFn(b.time);
      if (!current || current._bucket !== bucketKey) {
        if (current) {
          delete current._bucket;
          out.push(current);
        }
        current = {
          _bucket: bucketKey,
          time: bucketKey,
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
          volume: b.volume || 0,
          turnover: b.turnover || 0,
          settled: b.settled,
          engineMulti: true
        };
      } else {
        if (b.high > current.high) current.high = b.high;
        if (b.low < current.low) current.low = b.low;
        current.close = b.close;
        current.volume += (b.volume || 0);
        current.turnover += (b.turnover || 0);
        current.settled = current.settled && b.settled;
      }
    }
    if (current) {
      delete current._bucket;
      out.push(current);
    }
    return out;
  }

  function maxSettledYmFor(state) {
    var settledCount = (state.reports || []).length;
    if (settledCount <= 0) return '1984-12';
    return monthLabelFor(state.scenario, settledCount - 1);
  }

  function buildEquityDailyBars(state, assetKey, view) {
    var pack = historyPack();
    if (!pack || !pack.equities[assetKey]) return null;
    var dates = pack.dates;
    var rows = pack.equities[assetKey];
    var maxYm = maxSettledYmFor(state);
    var bars = [];
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var d = dates[r[0]];
      if (d.slice(0, 7) > maxYm) break;
      var vol = r[5] || 0;
      bars.push({
        time: d,
        open: r[1],
        high: r[2],
        low: r[3],
        close: r[4],
        volume: vol,
        turnover: Math.round(vol * r[4]),
        settled: true,
        engineMulti: true
      });
    }
    if (!state.ended) {
      var livePrice = currentValueForKey(state, view, assetKey);
      if (livePrice != null) {
        var liveTime = monthTimeFor(state.scenario, state.turnIndex);
        var prevClose = bars.length ? bars[bars.length - 1].close : livePrice;
        if (!bars.length || bars[bars.length - 1].time < liveTime) {
          bars.push({
            time: liveTime,
            open: prevClose,
            high: Math.max(prevClose, livePrice),
            low: Math.min(prevClose, livePrice),
            close: livePrice,
            volume: 0,
            turnover: 0,
            settled: false,
            engineMulti: true
          });
        }
      }
    }
    return bars.length ? bars : null;
  }

  function buildIndexDailyBars(state, view) {
    var pack = historyPack();
    if (!pack || state.scenarioId !== 'real-japan72-v1') return null;

    // Prefer real historical NIKKEI225 daily series when present in historyPack.
    if (Array.isArray(pack.nikkei225) && pack.nikkei225.length) {
      var maxYmN = maxSettledYmFor(state);
      var currentYmN = monthLabelFor(state.scenario, Math.min(state.turnIndex, state.scenario.turns - 1));
      // Aggregate real daily volume & turnover from the 24 curated TSE component stocks by date
      var volByDate = {};
      var turnByDate = {};
      var packDates = pack.dates || [];
      var assetsN = state.scenario.assets || [];
      for (var ai = 0; ai < assetsN.length; ai++) {
        var eqRows = pack.equities[assetsN[ai].id];
        if (!eqRows) continue;
        for (var ri = 0; ri < eqRows.length; ri++) {
          var er = eqRows[ri];
          var ed = packDates[er[0]];
          if (!ed || ed.slice(0, 7) > maxYmN) break;
          var ev = er[5] || 0;
          volByDate[ed] = (volByDate[ed] || 0) + ev;
          turnByDate[ed] = (turnByDate[ed] || 0) + Math.round(ev * er[4]);
        }
      }

      var nBars = [];
      var prevN = null;
      var firstCurrentMonthRow = null;
      for (var k = 0; k < pack.nikkei225.length; k++) {
        var rowN = pack.nikkei225[k];
        var dN = rowN[0];
        var ymN = dN.slice(0, 7);
        var closeN = rowN[1];
        if (ymN <= maxYmN) {
          var openN = prevN != null ? prevN : closeN;
          nBars.push({
            time: dN,
            open: openN,
            high: Math.max(openN, closeN),
            low: Math.min(openN, closeN),
            close: closeN,
            volume: volByDate[dN] || 0,
            turnover: turnByDate[dN] || 0,
            settled: true,
            engineMulti: true
          });
          prevN = closeN;
        } else if (!state.ended && ymN === currentYmN && !firstCurrentMonthRow) {
          firstCurrentMonthRow = rowN;
          break;
        } else if (ymN > currentYmN) {
          break;
        }
      }
      if (!state.ended && firstCurrentMonthRow) {
        var liveOpen = prevN != null ? prevN : firstCurrentMonthRow[1];
        var liveClose = firstCurrentMonthRow[1];
        nBars.push({
          time: monthTimeFor(state.scenario, state.turnIndex),
          open: liveOpen,
          high: Math.max(liveOpen, liveClose),
          low: Math.min(liveOpen, liveClose),
          close: liveClose,
          volume: 0,
          turnover: 0,
          settled: false,
          engineMulti: true
        });
      }
      if (nBars.length) return nBars;
    }

    var dates = pack.dates;
    var maxYm = maxSettledYmFor(state);
    var assets = state.scenario.assets || [];
    // Build per-date index accumulator across listed stocks with real history
    var byDateIdx = {};
    var usedIndices = [];
    for (var a = 0; a < assets.length; a++) {
      var asset = assets[a];
      var rows = pack.equities[asset.id];
      if (!rows || !rows.length) continue;
      var base = asset.initialReferencePriceYen > 0 ? asset.initialReferencePriceYen : 1;
      var w = asset.indexWeightBp;
      for (var r = 0; r < rows.length; r++) {
        var row = rows[r];
        var dIdx = row[0];
        var d = dates[dIdx];
        if (d.slice(0, 7) > maxYm) break;
        var acc = byDateIdx[dIdx];
        if (!acc) {
          acc = { w: 0, o: 0, h: 0, l: 0, c: 0, v: 0, t: 0 };
          byDateIdx[dIdx] = acc;
          usedIndices.push(dIdx);
        }
        acc.w += w;
        acc.o += (w * row[1]) / base;
        acc.h += (w * row[2]) / base;
        acc.l += (w * row[3]) / base;
        acc.c += (w * row[4]) / base;
        acc.v += (row[5] || 0);
        acc.t += Math.round((row[5] || 0) * row[4]);
      }
    }
    if (!usedIndices.length) return null;
    usedIndices.sort(function (x, y) { return x - y; });
    var bars = [];
    for (var i = 0; i < usedIndices.length; i++) {
      var idx = usedIndices[i];
      var item = byDateIdx[idx];
      if (!item || item.w <= 0) continue;
      var scale = 10000 / item.w;
      var o = Math.round(item.o * scale);
      var h = Math.round(item.h * scale);
      var l = Math.round(item.l * scale);
      var c = Math.round(item.c * scale);
      bars.push({
        time: dates[idx],
        open: o,
        high: Math.max(h, o, c),
        low: Math.min(l, o, c),
        close: c,
        volume: item.v,
        turnover: item.t,
        settled: true,
        engineMulti: true
      });
    }
    if (!state.ended) {
      var liveIdx = view.stockIndexPoints;
      var liveTime = monthTimeFor(state.scenario, state.turnIndex);
      var prevClose = bars.length ? bars[bars.length - 1].close : liveIdx;
      if (!bars.length || bars[bars.length - 1].time < liveTime) {
        bars.push({
          time: liveTime,
          open: prevClose,
          high: Math.max(prevClose, liveIdx),
          low: Math.min(prevClose, liveIdx),
          close: liveIdx,
          volume: 0,
          turnover: 0,
          settled: false,
          engineMulti: true
        });
      }
    }
    return bars;
  }

  function build1984PrologueMonthly(state, key, view) {
    var daily = key === 'index'
      ? buildIndexDailyBars(state, view)
      : buildEquityDailyBars(state, key, view);
    if (!daily || !daily.length) return [];
    var only1984 = daily.filter(function (b) { return b.time < '1985-01-01'; });
    if (!only1984.length) return [];
    return aggregateBars(only1984, function (d) { return d.slice(0, 7) + '-01'; });
  }

  function buildBars(state, key, periodId) {
    var period = periodId || '1d';
    var view = viewOf(state);
    var reports = state.reports || [];
    var count = reports.length + (state.ended ? 0 : 1);
    var bars = [];
    var i;

    if (key === 'CR-POLICY') {
      var policies = state.scenario.policyByTurn || [];
      var maxTurn = Math.min(count, policies.length);
      var prevRate = policies.length ? Math.round(policies[0].policyRateAnnualBp) / 100 : 0;
      for (i = 0; i < maxTurn; i++) {
        var rate = Math.round(policies[i].policyRateAnnualBp) / 100;
        var openRate = i === 0 ? rate : prevRate;
        bars.push({
          time: monthTimeFor(state.scenario, i),
          monthIndex: i,
          monthLabel: monthLabelFor(state.scenario, i),
          open: openRate,
          high: Math.max(openRate, rate),
          low: Math.min(openRate, rate),
          close: rate,
          volume: 0,
          turnover: 0,
          settled: i < reports.length,
          engineMulti: true
        });
        prevRate = rate;
      }
      return { bars: bars, view: view, isMacro: false, hasVolume: false };
    }

    var dailyMacroBars = buildDailyMacroBars(state, key, period);
    if (dailyMacroBars && dailyMacroBars.length) {
      return { bars: dailyMacroBars, view: view, isMacro: true, hasVolume: true };
    }

    var macro = findMacroSeries(key);
    if (macro && Array.isArray(macro.values) && macro.values.length > 1) {
      var pack = G.overviewMacroData || {};
      var prologueMonths = typeof pack.prologueMonths === 'number' ? pack.prologueMonths : 0;
      var months = Array.isArray(pack.months) ? pack.months : [];
      var totalVisible = Math.min(prologueMonths + count, macro.values.length - 1);
      for (i = 0; i < totalVisible; i++) {
        var mOpen = macro.values[i];
        var mClose = macro.values[i + 1];
        var mLabel = months[i + 1] || monthLabelFor(state.scenario, i - prologueMonths);
        bars.push({
          time: mLabel + '-01',
          monthIndex: i - prologueMonths,
          monthLabel: mLabel,
          open: mOpen,
          high: Math.max(mOpen, mClose),
          low: Math.min(mOpen, mClose),
          close: mClose,
          volume: 0,
          turnover: 0,
          settled: i < prologueMonths + reports.length,
          engineMulti: true,
          readOnlyMacro: true
        });
      }
      return { bars: bars, view: view, isMacro: true, hasVolume: false };
    }

    var stockAsset = findScenarioAsset(state, key);
    if (stockAsset && !isAssetListed(stockAsset, state)) return null;
    var startTurn = stockAsset && typeof stockAsset.ipoTurnIndex === 'number' ? stockAsset.ipoTurnIndex : 0;

    // Daily & weekly real OHLCV for real stocks and stock index
    if (period === '1d' || period === '1w') {
      var daily = key === 'index'
        ? buildIndexDailyBars(state, view)
        : buildEquityDailyBars(state, key, view);
      if (daily && daily.length) {
        var outBars = period === '1w' ? aggregateBars(daily, mondayOf) : daily;
        return { bars: outBars, view: view, isMacro: false, hasVolume: true };
      }
    }

    // Monthly (1M): for real Nikkei 225, aggregate directly from the truncated real daily series
    if (key === 'index' && state.scenarioId === 'real-japan72-v1') {
      var nDaily = buildIndexDailyBars(state, view);
      if (nDaily && nDaily.length) {
        return {
          bars: aggregateBars(nDaily, function (d) { return d.slice(0, 7) + '-01'; }),
          view: view,
          isMacro: false,
          hasVolume: false
        };
      }
    }

    // Monthly (1M) or fallback for land/legacy stocks: prepend 1984 real prologue when available
    var prologue = (key === 'index' || stockAsset) && startTurn === 0
      ? build1984PrologueMonthly(state, key, view)
      : [];
    for (i = 0; i < prologue.length; i++) bars.push(prologue[i]);

    var start = initialValueForKey(state, key);
    if (start == null) return null;
    var prevClose = bars.length ? bars[bars.length - 1].close : start;

    for (i = startTurn; i < count; i++) {
      var settled = i < reports.length;
      var close = settled
        ? reportValueForKey(state, reports[i], key)
        : currentValueForKey(state, view, key);
      if (close == null) close = prevClose;
      var open = i === startTurn ? prevClose : prevClose;
      var high = Math.max(open, close);
      var low = Math.min(open, close);
      bars.push({
        time: monthTimeFor(state.scenario, i),
        monthIndex: i,
        monthLabel: monthLabelFor(state.scenario, i),
        open: open,
        high: high,
        low: low,
        close: close,
        volume: 0,
        turnover: 0,
        settled: settled,
        engineMulti: true
      });
      prevClose = close;
    }

    return { bars: bars, view: view, isMacro: false, hasVolume: prologue.length > 0 };
  }

  function movingAverage(bars, n) {
    var out = new Array(bars.length);
    var sum = 0;
    for (var i = 0; i < bars.length; i++) {
      sum += bars[i].close;
      if (i >= n) sum -= bars[i - n].close;
      out[i] = i >= n - 1
        ? { time: bars[i].time, value: Math.round((sum / n) * 100) / 100 }
        : null;
    }
    return out;
  }

  function endReasonLabel(reason) {
    if (reason === 'HORIZON') return '存续期结束（72 回合）';
    if (reason === 'DEFAULT') return '违约清算';
    if (reason === 'BANKRUPTCY') return '净资产归零破产';
    return '已结束';
  }

  function statusFor(state, view) {
    if (state.ended) {
      return view.endReason === 'HORIZON'
        ? { key: 'survived', label: '终局' }
        : { key: 'bankrupt', label: view.endReason === 'DEFAULT' ? '违约' : '已破产' };
    }
    return { key: 'running', label: '进行中' };
  }

  function estimateNextMonthCashflow(state, view) {
    var policy = view.currentPolicy;
    var stockVal = 0;
    for (var i = 0; i < view.positions.length; i++) stockVal += view.positions[i].marketValueYen;
    var landVal = 0;
    for (var j = 0; j < view.land.length; j++) {
      if (view.land[j].owned) landVal += view.land[j].marketValueYen;
    }
    var dividendYen = policy ? Math.floor((stockVal * policy.dividendYieldAnnualBp) / 120000) : 0;
    var rentYen = policy ? Math.floor((landVal * policy.rentYieldAnnualBp) / 120000) : 0;
    var interestDueYen = 0;
    var shortDebtDueYen = 0;
    for (var k = 0; k < view.contracts.length; k++) {
      var c = view.contracts[k];
      if (c.status === 'closed') continue;
      interestDueYen += Math.ceil((c.principalYen * c.annualRateBp) / 120000) + c.unpaidInterestYen;
      if (c.maturityTurnIndex <= view.turnIndex) {
        shortDebtDueYen += c.principalYen;
      }
    }
    var operatingCashYen = view.cashYen + dividendYen + rentYen - interestDueYen;
    return {
      dividendYen: dividendYen,
      rentYen: rentYen,
      interestDueYen: interestDueYen,
      shortDebtDueYen: shortDebtDueYen,
      operatingCashYen: operatingCashYen,
      cashShort: operatingCashYen < 0
    };
  }

  SRC.isMultiState = isMultiState;
  SRC.PROVIDER = PROVIDER;

  SRC.getPeriods = function () {
    return PERIODS.map(function (p) { return { id: p.id, label: p.label, kind: p.kind }; });
  };

  SRC.getTabs = function () {
    return TABS.map(function (t) { return { id: t.id, label: t.label }; });
  };

  SRC.getDefaultPeriod = function () {
    return '1d';
  };

  SRC.getDefaultAsset = function (state, tab) {
    if (tab === 'land') return 'land-index';
    if (tab === 'commodities') return findDailyMacroRows('FUT-CL') ? 'FUT-CL' : 'CMD-IDX';
    if (tab === 'fx') return 'FX-USDJPY';
    if (tab === 'credit') return 'CR-POLICY';
    return 'index';
  };

  SRC.getVisibleBars = function (periodId) {
    if (periodId === '1d') return 110;
    if (periodId === '1w') return 60;
    if (periodId === '1M') return 72;
    return 0;
  };

  SRC.getAssets = function (state) {
    if (!isMultiState(state)) return [];
    return buildAssetList(state);
  };

  SRC.getAsset = function (state, key) {
    if (!isMultiState(state)) return null;
    return findAsset(state, key);
  };

  SRC.getSeries = function (state, key, periodId) {
    var period = periodId || '1d';
    var knownPeriod = PERIOD_IDS.indexOf(period) >= 0;
    if (!isMultiState(state) || !knownPeriod) {
      return {
        available: false,
        assetKey: key,
        period: period,
        kind: 'candle',
        bars: [],
        count: 0,
        sourceNote: SOURCE_NOTE,
        engineMulti: true,
        engineV2: true
      };
    }
    var built = buildBars(state, key, period);
    if (!built) {
      return {
        available: false,
        assetKey: key,
        period: period,
        kind: 'candle',
        bars: [],
        count: 0,
        sourceNote: SOURCE_NOTE,
        engineMulti: true,
        engineV2: true
      };
    }
    return {
      available: true,
      assetKey: key,
      period: period,
      kind: 'candle',
      bars: built.bars,
      count: built.bars.length,
      sourceNote: '',
      badgeLabel: '',
      engineMulti: true,
      engineV2: false
    };
  };

  SRC.getIndicators = function (state, key, periodId) {
    var series = SRC.getSeries(state, key, periodId);
    if (!series.available) {
      return { available: false, ma: { ma7: [], ma25: [], ma99: [] } };
    }
    return {
      available: true,
      ma: {
        ma7: movingAverage(series.bars, 7),
        ma25: movingAverage(series.bars, 25),
        ma99: movingAverage(series.bars, 99)
      }
    };
  };

  SRC.getStats = function (state, key, periodId) {
    var series = SRC.getSeries(state, key, periodId);
    if (!series.available || !series.bars.length) {
      return { available: false };
    }
    var latest = series.bars[series.bars.length - 1];
    var prev = series.bars.length > 1 ? series.bars[series.bars.length - 2] : latest;
    var base = latest.open > 0 ? latest.open : 1;
    var change = Math.round((latest.close - latest.open) * 100) / 100;
    var changeBp = Math.round(((latest.close - latest.open) * 10000) / base);
    return {
      available: true,
      current: latest.close,
      previousClose: prev.close,
      open: latest.open,
      high: latest.high,
      low: latest.low,
      close: latest.close,
      change: change,
      changeBp: changeBp,
      monthVolume: null,
      monthTurnover: null,
      volumeAvailable: false
    };
  };

  SRC.getMonthly = function (state, key) {
    return SRC.getSeries(state, key, '1M');
  };

  SRC.getPrologue = function () {
    return { available: false, bars: [] };
  };

  SRC.getHeader = function (state) {
    var view = viewOf(state);
    var round = Math.min(view.turnIndex + 1, view.totalTurns);
    var actName = view.act ? ('Act ' + view.act.id + ' · ' + view.act.name) : '终局';
    return {
      round: round,
      turns: view.totalTurns,
      monthLabel: view.monthLabel,
      actName: actName,
      status: statusFor(state, view),
      historyCount: (state.reports || []).length,
      ended: state.ended,
      endReason: view.endReason,
      endReasonLabel: state.ended ? endReasonLabel(view.endReason) : '',
      engineMulti: true,
      engineV2: false,
      engine: 'multi',
      datasetLabel: state.scenarioId === 'real-japan72-v1'
        ? '日本实景 · 真实历史参考'
        : '新引擎 · 72回合多资产'
    };
  };

  SRC.getAccount = function (state) {
    var view = viewOf(state);
    var policy = view.currentPolicy;
    var stockValYen = 0;
    for (var i = 0; i < view.positions.length; i++) stockValYen += view.positions[i].marketValueYen;
    var landValYen = 0;
    for (var j = 0; j < view.land.length; j++) {
      if (view.land[j].owned) landValYen += view.land[j].marketValueYen;
    }
    var stockPool = view.pools.stock;
    var landPool = view.pools.land;
    var unsecuredPool = view.pools.unsecured;
    var totalAvailableYen = stockPool.availableYen + landPool.availableYen + unsecuredPool.availableYen;
    var totalCollateralYen = stockPool.collateralValueYen + landPool.collateralValueYen;
    var totalCapacityYen = stockPool.capacityYen + landPool.capacityYen + unsecuredPool.capacityYen;
    var effectiveLtvBp = totalCollateralYen > 0
      ? Math.round((view.totalDebtYen * 10000) / totalCollateralYen)
      : 0;

    return {
      engineMulti: true,
      engineV2: false,
      unit: '万元',
      equity: toWan(view.netWorthYen),
      cash: toWan(view.cashYen),
      debt: toWan(view.totalDebtYen),
      unpaidInterest: toWan(view.totalUnpaidInterestYen),
      stockValue: toWan(stockValYen),
      landValue: toWan(landValYen),
      collateralCapacity: toWan(totalCapacityYen),
      availableBorrow: toWan(totalAvailableYen),
      ltvBp: effectiveLtvBp,
      ltvLimitBp: policy ? policy.stockPoolLtvBp : 0,
      discountBp: policy ? policy.stockDiscountBp : 0,
      annualRateBp: policy ? policy.policyRateAnnualBp : 0,
      forcedSaleCount: view.forcedSaleCount,
      pools: view.pools
    };
  };

  SRC.getSettlement = function (state) {
    var view = viewOf(state);
    var est = estimateNextMonthCashflow(state, view);
    return {
      engineMulti: true,
      engineV2: false,
      rent: toWan(est.rentYen),
      dividend: toWan(est.dividendYen),
      income: toWan(est.rentYen + est.dividendYen),
      interestDue: toWan(est.interestDueYen),
      shortDebtDue: toWan(est.shortDebtDueYen),
      operatingCash: toWan(est.operatingCashYen),
      cashShort: est.cashShort,
      canSettle: !state.ended,
      buttonLabel: state.ended ? '本局已结束' : '结算下一月',
      note: '月结按新引擎规则执行：五池重定价 → 股息/租金 → 逐合同计息 → 到期续借 → 现金优先逐池追保。',
      flow: [
        { label: '预计租金', value: toWan(est.rentYen), sign: '+', tone: est.rentYen > 0 ? 'up' : 'neutral' },
        { label: '预计股息', value: toWan(est.dividendYen), sign: '+', tone: est.dividendYen > 0 ? 'up' : 'neutral' },
        { label: '预计利息', value: toWan(est.interestDueYen), sign: est.interestDueYen > 0 ? '-' : '', tone: est.interestDueYen > 0 ? 'down' : 'neutral' },
        { label: '本月到期短债', value: toWan(est.shortDebtDueYen), sign: '', tone: 'neutral' }
      ],
      totalLabel: '预计结余现金',
      totalValue: toWan(est.operatingCashYen),
      totalUnit: '万元',
      totalTone: est.cashShort ? 'down' : 'neutral'
    };
  };

  SRC.getEconomic = function (state) {
    var view = viewOf(state);
    var policy = view.currentPolicy;
    var stockPool = view.pools.stock;
    var landPool = view.pools.land;
    var unsecured = view.pools.unsecured;
    var rateBp = policy ? policy.policyRateAnnualBp : 0;
    var stockLtvBp = policy ? policy.stockPoolLtvBp : 0;
    var landLtvBp = policy ? policy.landPoolLtvBp : 0;
    var rolloverBp = policy ? policy.rolloverBaseBp : 0;
    var shortBp = policy ? policy.newBorrowShortBp : 0;

    return [
      {
        id: 'policy',
        label: '政策与利率',
        metrics: [
          { key: 'policyRate', label: '政策年利率', raw: rateBp, valueText: (rateBp / 100).toFixed(2) + '%', tone: rateBp >= 800 ? 'down' : 'neutral', barPct: Math.min(100, Math.round(rateBp / 15)) },
          { key: 'rolloverBase', label: '续借基础率', raw: rolloverBp, valueText: (rolloverBp / 100).toFixed(1) + '%', tone: rolloverBp < 8000 ? 'down' : 'up', barPct: Math.round(rolloverBp / 100) },
          { key: 'newShortBp', label: '新借短债比', raw: shortBp, valueText: (shortBp / 100).toFixed(0) + '%', tone: shortBp >= 6000 ? 'down' : 'neutral', barPct: Math.round(shortBp / 100) },
          { key: 'gauge', label: '收购压力', raw: view.acquisitionGauge, valueText: groupDigits(view.acquisitionGauge) + ' / 10,000', tone: view.acquisitionGauge >= 7500 ? 'down' : 'neutral', barPct: Math.round(view.acquisitionGauge / 100) }
        ]
      },
      {
        id: 'collateral',
        label: '共享抵押池',
        metrics: [
          { key: 'stockPool', label: '股票池可借', raw: stockPool.availableYen, valueText: groupDigits(toWanInt(stockPool.availableYen)) + ' 万', tone: 'neutral', barPct: null },
          { key: 'landPool', label: '土地池可借', raw: landPool.availableYen, valueText: groupDigits(toWanInt(landPool.availableYen)) + ' 万', tone: 'neutral', barPct: null },
          { key: 'unsecured', label: '无抵押可借', raw: unsecured.availableYen, valueText: groupDigits(toWanInt(unsecured.availableYen)) + ' 万', tone: 'neutral', barPct: null },
          { key: 'ltvCaps', label: '股/地 LTV 上限', raw: stockLtvBp, valueText: (stockLtvBp / 100).toFixed(0) + '% / ' + (landLtvBp / 100).toFixed(0) + '%', tone: 'neutral', barPct: null }
        ]
      },
      {
        id: 'market',
        label: '市场快照',
        metrics: [
          {
            key: 'stockIdx',
            label: state.scenarioId === 'real-japan72-v1' ? '日经225' : '股票综合指数',
            raw: (function () {
              if (state.scenarioId === 'real-japan72-v1') {
                var st = SRC.getStats(state, 'index', '1d');
                if (st && st.available) return st.current;
              }
              return view.stockIndexPoints;
            })(),
            valueText: (function () {
              if (state.scenarioId === 'real-japan72-v1') {
                var st = SRC.getStats(state, 'index', '1d');
                if (st && st.available) return groupDigits(st.current);
              }
              return groupDigits(view.stockIndexPoints);
            })(),
            tone: view.stockIndexPoints >= 10000 ? 'up' : 'down',
            barPct: null
          },
          { key: 'landIdx', label: '地价综合指数', raw: currentLandIndex(state), valueText: groupDigits(currentLandIndex(state)), tone: currentLandIndex(state) >= 10000 ? 'up' : 'down', barPct: null },
          { key: 'contracts', label: '在途合同', raw: view.contracts.filter(function (c) { return c.status !== 'closed'; }).length, valueText: view.contracts.filter(function (c) { return c.status !== 'closed'; }).length + ' 笔', tone: 'neutral', barPct: null },
          { key: 'forced', label: '累计强平', raw: view.forcedSaleCount, valueText: view.forcedSaleCount + ' 次', tone: view.forcedSaleCount > 0 ? 'down' : 'neutral', barPct: null }
        ]
      }
    ];
  };

  SRC.getAssetSummary = function (state, key) {
    var asset = SRC.getAsset(state, key);
    if (!asset) return null;
    var stats = SRC.getStats(state, key, '1M');
    if (!stats.available) return null;
    return {
      asset: asset,
      current: stats.current,
      unit: asset.unit,
      month: {
        open: stats.open,
        high: stats.high,
        low: stats.low,
        close: stats.close,
        change: stats.change,
        changeBp: stats.changeBp,
        officialChangeBp: stats.changeBp,
        volume: null,
        turnover: null
      }
    };
  };

  SRC.getTicker = function (state) {
    var assets = buildAssetList(state);
    var out = [];
    for (var i = 0; i < assets.length; i++) {
      var asset = assets[i];
      var stats = SRC.getStats(state, asset.key, '1M');
      if (!stats.available) continue;
      var tone = stats.changeBp > 0 ? 'up' : (stats.changeBp < 0 ? 'down' : 'flat');
      out.push({
        key: asset.key,
        code: asset.code,
        name: asset.name,
        title: asset.name + '（' + asset.code + '）',
        value: stats.current,
        unit: asset.unit,
        changeBp: stats.changeBp,
        tone: tone
      });
    }
    return out;
  };

  SRC.getNews = function (state) {
    if (!isMultiState(state)) return [];
    var view = viewOf(state);
    var items = (view.news || []).slice().sort(function (a, b) {
      if (b.atTurn !== a.atTurn) return b.atTurn - a.atTurn;
      return b.id.localeCompare(a.id);
    });
    return items.map(function (item, idx) {
      return {
        id: item.id,
        at: item.atTurn + 1,
        order: items.length - idx,
        timeLabel: monthLabelFor(state.scenario, item.atTurn),
        title: item.title,
        text: item.text,
        read: item.read,
        readOnly: false,
        engine: 'multi'
      };
    });
  };

  SRC.getNewsList = SRC.getNews;

  SRC.getPlainStockSector = function (id) {
    return STOCK_SECTORS[id] || '上市企业';
  };

  SRC.describe = function () {
    return {
      provider: PROVIDER,
      readOnly: true,
      periods: PERIOD_IDS.slice(),
      capabilities: {
        intraday: false,
        orderBook: false,
        multiAsset: true
      }
    };
  };

  G.overviewMultiSource = SRC;
})(window.Game = window.Game || {});
