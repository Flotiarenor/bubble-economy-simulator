(function (G) {
  'use strict';

  var B = G.balance;
  var sim = G.sim;
  var S = G.state;

  // Runtime mode selection:
  // - Default on index.html (legacy scripts removed) is 'multi' (EngineMulti).
  // - ?engine=v2 previews the frozen Phase 1 single-asset engine.
  // - Legacy archived scripts stay runnable when explicitly loaded in tests.
  var engineV2ModeApi = G.engineV2Mode || null;
  var engineV2Mode = engineV2ModeApi
    ? engineV2ModeApi.setMode(engineV2ModeApi.detectFromLocation())
    : 'legacy';
  function isEngineV2() { return engineV2Mode === 'v2'; }
  function isEngineMulti() { return engineV2Mode === 'multi'; }
  var engineV2CommandSeq = 0;

  var gameState = isEngineMulti()
    ? engineV2ModeApi.createMultiInitialState()
    : (isEngineV2() ? engineV2ModeApi.createInitialState() : S.initState(B.defaultSeed));
  var uiNotice = '';
  var activeView = 'overview';
  var overviewUi = G.overview.defaultUi(gameState);
  var saveUi = { open: false, tab: 'save', slots: [], notice: '', slotName: '' };
  var saveSlotSeq = 0;
  var appRoot = null;
  var chartHost = null;
  var chartInstance = null;
  var chartSeries = null;
  var chartAreaSeries = null;
  var chartAvgSeries = null;
  var chartCandleSeries = null;
  var chartMaSeries = null;
  var chartVolumeSeries = null; // the only histogram, owned by native pane 1
  var chartResizeObserver = null;
  var chartDataKey = null;
  var chartLegendEl = null;
  var chartVolumeLegendEl = null;
  var chartVolumeOverlayEl = null;
  var chartAxisTimeEl = null;
  var chartAxisPriceEl = null;
  var chartVolumeTagEl = null;
  var chartRecordsByTime = {};
  var chartRenderState = null;
  var chartHoverDebug = null;
  var chartMetrics = {
    created: 0, mounts: 0, updates: 0,
    seriesCreated: 0, priceSeriesCreated: 0, volumeSeriesCreated: 0
  };

  // ---------------------------------------------------------------------------
  // Phase 2 dev harness (the real action layer drives this)
  // ---------------------------------------------------------------------------

  function must(result) {
    if (!result.ok) throw new Error('[dev] action failed: ' + result.msg);
    return result.state;
  }

  // Test-only aggressive policy. It now uses only public Game.actions calls;
  // the production start never runs this.
  function buyAffordableParcels(state, reserve) {
    var bought = true;
    while (bought) {
      bought = false;
      var parcels = G.land.list(state).filter(function (p) {
        return !p.owned && p.marketValue + reserve <= state.cash;
      }).sort(function (a, b) {
        return a.marketValue - b.marketValue;
      });
      if (parcels.length) {
        state = must(G.actions.buyLand(state, parcels[0].id));
        bought = true;
      }
    }
    return state;
  }

  function prepareLeverage(state, round) {
    if (round > B.dev.leverageLastRound) return state;

    for (var k = 0; k < B.dev.leverageIterations; k++) {
      var reserve = sim.getInterestDue(state) * B.dev.leverageReserveMonths;
      state = buyAffordableParcels(state, reserve);

      var capacity = state.metrics.availableBorrow;
      if (capacity <= 0) break;
      state = must(G.actions.borrow(state, capacity));
    }

    var endReserve = sim.getInterestDue(state) * B.dev.leverageReserveMonths;
    state = buyAffordableParcels(state, endReserve);
    return state;
  }

  function devRow(state) {
    return {
      t: state.lastTurn.round,
      g: state.lastTurn.g,
      book: state.land.book,
      equity: state.metrics.equity,
      debt: state.debt.total,
      // The next round's environment may already be loaded on state.metrics,
      // so use the LTV recorded for the settled round.
      LTV: sim.formatBpPercent(state.lastTurn.ltvBp),
      cash: state.cash,
      heat: state.market.heat,
      event: state.lastTurn.event
    };
  }

  G.dev = {};

  // Game.dev.runTurns(72) is the acceptance hook. Both scenarios go through
  // Game.actions; pass { scenario: 'start' } for the untouched production start.
  G.dev.runTurns = function (turns, options) {
    options = options || {};
    if (typeof turns !== 'number' || !Number.isFinite(turns)) turns = B.TURNS_MAX;
    turns = Math.max(1, Math.min(B.TURNS_MAX, Math.floor(turns)));

    var scenario = options.scenario === 'start' ? 'start' : 'leverage';
    var state = S.initState(options.seed);
    var rows = [];

    for (var i = 0; i < turns; i++) {
      if (state.over || state.flags.interestShort) break;
      var round = state.t + 1;
      if (scenario === 'leverage') state = prepareLeverage(state, round);

      var settled = G.actions.settleTurn(state);
      if (!settled.ok) throw new Error('[dev] settle failed: ' + settled.msg);
      state = settled.state;

      // The settlement now stops immediately at step 3 if cash cannot pay
      // interest. This dev policy resolves that prompt immediately by borrowing.
      if (state.flags.interestShort) {
        var resolved = G.actions.borrowToPay(state);
        if (!resolved.ok) throw new Error('[dev] interest resolution failed: ' + resolved.msg);
        state = resolved.state;
      }

      rows.push(devRow(state));
    }

    if (!options.silent) {
      if (console.table) console.table(rows);
      console.log(
        '[dev] scenario=' + (scenario === 'leverage' ? 'leverage (test-only policy, real actions)' : 'start')
        + ' seed=' + state.rngSeed
        + ' settled=' + rows.length
        + ' over=' + state.over
        + ' survived=' + state.flags.survived
        + ' reason=' + (state.overReason || (state.flags.survived ? 'survived to the end' : '-'))
        + ' t=' + state.t
      );
    }

    return { scenario: scenario, rows: rows, state: state };
  };

  // ---------------------------------------------------------------------------
  // Terminal UI: event delegation + persistent chart host.
  // All game-state changes go through Game.actions. overviewUi and the chart
  // instance are presentation state only and never enter gameState/saves.
  // ---------------------------------------------------------------------------

  function chartPalette(tone) {
    if (tone === 'up') {
      return {
        line: '#2EBD85',
        top: 'rgba(46, 189, 133, 0.25)',
        bottom: 'rgba(46, 189, 133, 0.015)'
      };
    }
    if (tone === 'down') {
      return {
        line: '#F6465D',
        top: 'rgba(246, 70, 93, 0.24)',
        bottom: 'rgba(246, 70, 93, 0.015)'
      };
    }
    return {
      line: '#F0B90B',
      top: 'rgba(240, 185, 11, 0.22)',
      bottom: 'rgba(240, 185, 11, 0.015)'
    };
  }

  function chartTimeKey(time) {
    if (typeof time === 'number') return String(time);
    if (typeof time === 'string') return time;
    if (time && typeof time === 'object' && typeof time.year === 'number') {
      var month = time.month || 1;
      var day = time.day || 1;
      return time.year + '-' + (month < 10 ? '0' + month : '' + month) + '-'
        + (day < 10 ? '0' + day : '' + day);
    }
    return '';
  }

  function hoverToneClass(tone) {
    if (tone === 'up') return 'is-up';
    if (tone === 'down') return 'is-down';
    return 'is-flat';
  }

  function hideAxisTags() {
    if (chartAxisTimeEl) chartAxisTimeEl.hidden = true;
    if (chartAxisPriceEl) chartAxisPriceEl.hidden = true;
    if (chartVolumeTagEl) chartVolumeTagEl.hidden = true;
  }

  function resetChartHover() {
    chartHoverDebug = null;
    if (!chartRenderState || !chartLegendEl) {
      hideAxisTags();
      return;
    }
    chartLegendEl.innerHTML = G.render.overviewLegend(
      chartRenderState.latest, chartRenderState.kind, chartRenderState.period);
    chartLegendEl.classList.remove('is-live');
    if (chartVolumeLegendEl) {
      chartVolumeLegendEl.innerHTML = G.render.overviewVolumeLegend(chartRenderState.latest);
      chartVolumeLegendEl.classList.remove('is-live');
    }
    hideAxisTags();
  }

  function updateHoverLegends(record) {
    if (chartLegendEl) {
      chartLegendEl.innerHTML = G.render.overviewLegend(
        record, chartRenderState.kind, chartRenderState.period);
      chartLegendEl.classList.add('is-live');
    }
    if (chartVolumeLegendEl) {
      chartVolumeLegendEl.innerHTML = G.render.overviewVolumeLegend(record);
      chartVolumeLegendEl.classList.add('is-live');
    }
  }

  function activePriceSeries() {
    return chartRenderState && chartRenderState.kind === 'intraday' ? chartAreaSeries : chartCandleSeries;
  }

  // One time tag at the global bottom axis, shared by both panes.
  function positionSharedTimeTag(record) {
    if (!chartHost || !chartInstance) return false;
    var width = chartHost.clientWidth;
    if (!width) return false;
    var x = chartInstance.timeScale().timeToCoordinate(record.time);
    if (x == null || !Number.isFinite(x)) return false;
    x = Math.max(38, Math.min(width - 26, x));
    if (chartAxisTimeEl) {
      chartAxisTimeEl.textContent = G.overview.formatTime(record.time, chartRenderState.period);
      chartAxisTimeEl.style.left = Math.round(x) + 'px';
      chartAxisTimeEl.hidden = false;
    }
    return true;
  }

  // paneIndex 0: the rounded price tag follows the pointer price on the price
  // pane's own right axis. The volume tag is never shown in this mode.
  function positionPricePaneTag(record, mouseY) {
    if (chartVolumeTagEl) chartVolumeTagEl.hidden = true;
    if (!chartHost || !chartInstance || !chartAxisPriceEl) return;
    if (!positionSharedTimeTag(record)) return;
    var active = activePriceSeries();
    var paneEl = chartInstance.panes()[0].getHTMLElement();
    var paneHeight = paneEl ? paneEl.getBoundingClientRect().height : chartHost.clientHeight;
    var y = Math.max(12, Math.min(paneHeight - 12, mouseY));
    var value = active && typeof active.coordinateToPrice === 'function'
      ? active.coordinateToPrice(y)
      : null;
    if (value == null || !Number.isFinite(value)) {
      chartAxisPriceEl.hidden = true;
      return;
    }
    chartAxisPriceEl.textContent = G.overview.formatNumber(Math.round(value * 100) / 100);
    chartAxisPriceEl.className = 'axis-tag axis-price-tag chart-price-tag ' + hoverToneClass(record.tone);
    chartAxisPriceEl.style.top = Math.round(y) + 'px';
    chartAxisPriceEl.hidden = false;
  }

  // paneIndex 1: hide the price tag entirely. The volume tag is mapped from the
  // pointer's pane-local Y through the histogram series' own right scale, then
  // placed on that same scale inside pane 1's DOM bounds.
  function positionVolumePaneTag(record, mouseY) {
    if (chartAxisPriceEl) chartAxisPriceEl.hidden = true;
    if (!chartHost || !chartInstance || !chartVolumeTagEl || !chartVolumeSeries) return null;
    if (!positionSharedTimeTag(record)) return null;
    var hostRect = chartHost.getBoundingClientRect();
    var paneEl = chartInstance.panes()[1].getHTMLElement();
    if (!paneEl) {
      chartVolumeTagEl.hidden = true;
      return null;
    }
    var paneRect = paneEl.getBoundingClientRect();
    var paneTop = paneRect.top - hostRect.top;
    var paneHeight = paneRect.height;
    var localY = Math.max(12, Math.min(paneHeight - 12, mouseY));
    var value = chartVolumeSeries.coordinateToPrice(localY);
    if (value == null || !Number.isFinite(value)) {
      chartVolumeTagEl.hidden = true;
      return null;
    }
    var tone = record.volumeTone || record.tone || 'flat';
    chartVolumeTagEl.textContent = G.overview.formatCompact(value);
    chartVolumeTagEl.className = 'axis-tag chart-volume-tag ' + hoverToneClass(tone);
    chartVolumeTagEl.style.top = Math.round(paneTop + localY) + 'px';
    chartVolumeTagEl.hidden = false;
    return {
      value: value,
      localY: localY,
      paneTop: paneTop,
      paneHeight: paneHeight,
      labelTop: paneTop + localY
    };
  }

  // Native single-chart crosshair: vertical spans both panes and horizontal is
  // confined to the hovered pane by v5 itself. Only legend and HTML tags are
  // maintained here; no cross-pane price is substituted for the volume scale.
  function handleChartHover(param) {
    if (!chartRenderState || !chartInstance || !chartHost) {
      hideAxisTags();
      return;
    }
    var record = param && param.time != null && param.point
      ? chartRecordsByTime[chartTimeKey(param.time)]
      : null;
    var paneIndex = param ? param.paneIndex : undefined;
    if (!record || param.point.x < 0 || param.point.y < 0
      || (paneIndex !== 0 && paneIndex !== 1)) {
      resetChartHover();
      return;
    }
    updateHoverLegends(record);
    if (paneIndex === 1) {
      var volumeTag = positionVolumePaneTag(record, param.point.y);
      chartHoverDebug = {
        paneIndex: 1,
        pointX: param.point.x,
        pointY: param.point.y,
        localY: volumeTag ? volumeTag.localY : null,
        paneTop: volumeTag ? volumeTag.paneTop : null,
        paneHeight: volumeTag ? volumeTag.paneHeight : null,
        volume: volumeTag ? volumeTag.value : null,
        volumeLabel: volumeTag ? chartVolumeTagEl.textContent : null,
        volumeLabelTop: volumeTag ? volumeTag.labelTop : null,
        priceLabelHidden: !!chartAxisPriceEl && chartAxisPriceEl.hidden,
        volumeLabelHidden: !!chartVolumeTagEl && chartVolumeTagEl.hidden
      };
    } else {
      positionPricePaneTag(record, param.point.y);
      chartHoverDebug = {
        paneIndex: 0,
        pointX: param.point.x,
        pointY: param.point.y,
        priceLabel: chartAxisPriceEl ? chartAxisPriceEl.textContent : null,
        priceLabelTop: chartAxisPriceEl ? parseFloat(chartAxisPriceEl.style.top) : null,
        priceLabelHidden: !!chartAxisPriceEl && chartAxisPriceEl.hidden,
        volumeLabelHidden: !!chartVolumeTagEl && chartVolumeTagEl.hidden
      };
    }
  }

  function scheduleVolumeOverlay() {
    var raf = typeof window.requestAnimationFrame === 'function'
      ? window.requestAnimationFrame.bind(window)
      : function (fn) { return setTimeout(fn, 0); };
    raf(function () {
      positionVolumeOverlay();
      raf(positionVolumeOverlay);
    });
  }

  function positionVolumeOverlay() {
    if (!chartInstance || !chartHost || !appRoot) return;
    var stage = appRoot.querySelector('.chart-stage');
    if (!stage) return;
    var panes = chartInstance.panes();
    if (panes.length < 2) return;
    var paneEl = panes[1].getHTMLElement();
    if (!paneEl) return;
    var sr = stage.getBoundingClientRect();
    var pr = paneEl.getBoundingClientRect();
    if (pr.height <= 0) return;
    var top = Math.max(0, Math.round(pr.top - sr.top - stage.clientTop));
    stage.style.setProperty('--volume-top', top + 'px');
    stage.style.setProperty('--volume-height', Math.round(pr.height) + 'px');
  }

  function resizeChart() {
    if (!chartInstance || !chartHost || !chartHost.isConnected) return;
    var slot = chartHost.parentNode;
    var width = chartHost.clientWidth || (slot ? slot.clientWidth : 0);
    var height = chartHost.clientHeight || (slot ? slot.clientHeight : 0);
    if (width > 0 && height > 0) {
      chartInstance.applyOptions({ width: width, height: height });
      scheduleVolumeOverlay();
    }
  }

  function setSeriesVisible(series, visible) {
    if (series) series.applyOptions({ visible: visible });
  }

  function baseChartOptions(width, height) {
    var lib = window.LightweightCharts;
    return {
      width: width,
      height: height,
      layout: {
        background: { type: 'solid', color: 'transparent' },
        textColor: '#929AA5',
        fontFamily: '"Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif',
        fontSize: 11,
        attributionLogo: false,
        panes: {
          enableResize: false,
          separatorColor: '#2e3744',
          separatorHoverColor: '#3a4554'
        }
      },
      grid: {
        vertLines: { color: 'rgba(51, 59, 71, 0.26)' },
        horzLines: { color: 'rgba(51, 59, 71, 0.34)' }
      },
      rightPriceScale: {
        borderVisible: false,
        entireTextOnly: true,
        minimumWidth: 66,
        scaleMargins: { top: 0.08, bottom: 0.08 }
      },
      timeScale: {
        borderVisible: false,
        visible: true,
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 4,
        barSpacing: 8,
        minBarSpacing: 1,
        lockVisibleTimeRangeOnResize: true
      },
      crosshair: {
        mode: lib.CrosshairMode ? lib.CrosshairMode.Normal : 0,
        vertLine: {
          color: 'rgba(240, 185, 11, 0.42)',
          width: 1,
          style: 2,
          labelVisible: false,
          labelBackgroundColor: '#29313D'
        },
        horzLine: {
          color: 'rgba(240, 185, 11, 0.42)',
          width: 1,
          style: 2,
          labelVisible: false,
          labelBackgroundColor: '#29313D'
        }
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: false
      },
      handleScale: {
        axisPressedMouseMove: true,
        mouseWheel: true,
        pinch: true
      },
      localization: {
        locale: 'zh-CN',
        priceFormatter: function (price) {
          return G.overview.formatNumber(Math.round(price * 100) / 100);
        }
      }
    };
  }

  function ensureChartInstance(slot) {
    if (!chartHost) {
      chartHost = document.createElement('div');
      chartHost.id = 'overview-chart-host';
      chartHost.className = 'market-chart-host single-pane-chart-host';
      chartHost.setAttribute('role', 'img');
    }
    if (chartHost.parentNode !== slot) slot.appendChild(chartHost);
    if (chartInstance) return true;

    var lib = window.LightweightCharts;
    if (!lib || typeof lib.createChart !== 'function' || !lib.AreaSeries
      || !lib.LineSeries || !lib.CandlestickSeries || !lib.HistogramSeries) {
      chartHost.classList.add('chart-unavailable');
      return false;
    }
    var width = Math.max(300, slot.clientWidth || chartHost.clientWidth || 600);
    var height = Math.max(220, slot.clientHeight || chartHost.clientHeight || 460);
    chartInstance = lib.createChart(chartHost, baseChartOptions(width, height));
    chartMetrics.created += 1;

    chartAreaSeries = chartInstance.addSeries(lib.AreaSeries, {
      lineColor: '#F0B90B',
      lineWidth: 2,
      topColor: 'rgba(240, 185, 11, 0.22)',
      bottomColor: 'rgba(240, 185, 11, 0.015)',
      priceLineVisible: true,
      priceLineWidth: 1,
      priceLineColor: 'rgba(240, 185, 11, 0.4)',
      lastValueVisible: true,
      crosshairMarkerVisible: true,
      crosshairMarkerRadius: 4,
      crosshairMarkerBorderColor: '#0B0E11',
      crosshairMarkerBackgroundColor: '#F0B90B',
      priceFormat: { type: 'price', precision: 0, minMove: 1 }
    }, 0);
    chartAvgSeries = chartInstance.addSeries(lib.LineSeries, {
      color: '#F0B90B',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
      priceFormat: { type: 'price', precision: 2, minMove: 0.01 },
      visible: false
    }, 0);
    chartCandleSeries = chartInstance.addSeries(lib.CandlestickSeries, {
      upColor: '#2EBD85',
      downColor: '#F6465D',
      borderUpColor: '#2EBD85',
      borderDownColor: '#F6465D',
      wickUpColor: '#2EBD85',
      wickDownColor: '#F6465D',
      borderVisible: true,
      priceLineVisible: true,
      priceLineWidth: 1,
      priceLineColor: 'rgba(240, 185, 11, 0.38)',
      lastValueVisible: true,
      priceFormat: { type: 'price', precision: 0, minMove: 1 },
      visible: false
    }, 0);
    chartMaSeries = {
      ma7: chartInstance.addSeries(lib.LineSeries, {
        color: '#F0B90B', lineWidth: 1, priceLineVisible: false, lastValueVisible: false,
        crosshairMarkerVisible: false, priceFormat: { type: 'price', precision: 2, minMove: 0.01 }, visible: false
      }, 0),
      ma25: chartInstance.addSeries(lib.LineSeries, {
        color: '#B48CFF', lineWidth: 1, priceLineVisible: false, lastValueVisible: false,
        crosshairMarkerVisible: false, priceFormat: { type: 'price', precision: 2, minMove: 0.01 }, visible: false
      }, 0),
      ma99: chartInstance.addSeries(lib.LineSeries, {
        color: '#4F9BFF', lineWidth: 1, priceLineVisible: false, lastValueVisible: false,
        crosshairMarkerVisible: false, priceFormat: { type: 'price', precision: 2, minMove: 0.01 }, visible: false
      }, 0)
    };
    chartMetrics.priceSeriesCreated = 6;

    chartInstance.addPane(true);
    chartVolumeSeries = chartInstance.addSeries(lib.HistogramSeries, {
      priceScaleId: 'right',
      priceFormat: { type: 'volume' },
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
      base: 0
    }, 1);
    chartMetrics.volumeSeriesCreated = 1;
    chartMetrics.seriesCreated = chartMetrics.priceSeriesCreated + chartMetrics.volumeSeriesCreated;

    var panes = chartInstance.panes();
    if (panes.length >= 2) {
      panes[0].setStretchFactor(3.2);
      panes[1].setStretchFactor(1);
    }
    chartInstance.priceScale('right', 0).applyOptions({ scaleMargins: { top: 0.08, bottom: 0.08 } });
    chartInstance.priceScale('right', 1).applyOptions({ scaleMargins: { top: 0.2, bottom: 0.02 } });

    chartSeries = chartAreaSeries;
    chartInstance.subscribeCrosshairMove(handleChartHover);
    chartInstance.timeScale().subscribeSizeChange(function () { scheduleVolumeOverlay(); });
    if (typeof ResizeObserver !== 'undefined' && !chartResizeObserver) {
      chartResizeObserver = new ResizeObserver(function () { resizeChart(); });
      chartResizeObserver.observe(chartHost);
    }
    return true;
  }

  function applyOverviewChart(model) {
    var slot = appRoot.querySelector('#overview-chart-slot');
    chartLegendEl = appRoot.querySelector('[data-chart-legend]');
    chartVolumeLegendEl = appRoot.querySelector('[data-chart-volume-legend]');
    chartVolumeOverlayEl = appRoot.querySelector('[data-volume-overlay]');
    chartAxisTimeEl = appRoot.querySelector('[data-axis-time]');
    chartAxisPriceEl = appRoot.querySelector('[data-axis-price]');
    chartVolumeTagEl = appRoot.querySelector('[data-chart-volume-label]');
    chartRenderState = model.chart;
    if (!slot) return;
    chartMetrics.mounts += 1;
    if (!ensureChartInstance(slot)) return;
    resizeChart();

    var chart = model.chart;
    chartRecordsByTime = {};
    for (var r = 0; r < chart.records.length; r++) {
      chartRecordsByTime[chartTimeKey(chart.records[r].time)] = chart.records[r];
    }
    chartHost.setAttribute('aria-label', chart.selected.name + ' ' + chart.periodLabel
      + '行情，共 ' + chart.count + ' 根，模拟行情；上方价格均线图，下方成交量图');
    if (chartDataKey === chart.signature) {
      scheduleVolumeOverlay();
      resetChartHover();
      return;
    }

    var isIntraday = chart.kind === 'intraday';
    var areaData = [];
    var avgData = [];
    var candleData = [];
    var volumeData = [];
    var ma7Data = [];
    var ma25Data = [];
    var ma99Data = [];
    var upVolume = 'rgba(46, 189, 133, 0.72)';
    var downVolume = 'rgba(246, 70, 93, 0.72)';

    for (var i = 0; i < chart.records.length; i++) {
      var rec = chart.records[i];
      volumeData.push({ time: rec.time, value: rec.volume, color: rec.volumeTone === 'up' ? upVolume : downVolume });
      if (isIntraday) {
        areaData.push({ time: rec.time, value: rec.price });
        if (rec.avgPrice != null) avgData.push({ time: rec.time, value: rec.avgPrice });
      } else {
        candleData.push({ time: rec.time, open: rec.open, high: rec.high, low: rec.low, close: rec.close });
        if (rec.ma7 != null) ma7Data.push({ time: rec.time, value: rec.ma7 });
        if (rec.ma25 != null) ma25Data.push({ time: rec.time, value: rec.ma25 });
        if (rec.ma99 != null) ma99Data.push({ time: rec.time, value: rec.ma99 });
      }
    }

    var empty = chart.empty;
    setSeriesVisible(chartAreaSeries, !empty && isIntraday);
    setSeriesVisible(chartAvgSeries, !empty && isIntraday);
    setSeriesVisible(chartCandleSeries, !empty && !isIntraday);
    setSeriesVisible(chartMaSeries.ma7, !empty && !isIntraday && ma7Data.length > 0);
    setSeriesVisible(chartMaSeries.ma25, !empty && !isIntraday && ma25Data.length > 0);
    setSeriesVisible(chartMaSeries.ma99, !empty && !isIntraday && ma99Data.length > 0);
    setSeriesVisible(chartVolumeSeries, !empty);

    if (isIntraday) {
      var palette = chartPalette(chart.latest ? chart.latest.tone : 'flat');
      chartAreaSeries.applyOptions({
        lineColor: palette.line,
        topColor: palette.top,
        bottomColor: palette.bottom,
        priceLineColor: palette.line === '#F0B90B' ? 'rgba(240, 185, 11, 0.4)' : palette.line,
        crosshairMarkerBackgroundColor: palette.line
      });
    }
    chartAreaSeries.setData(empty ? [] : areaData);
    chartAvgSeries.setData(empty ? [] : avgData);
    chartCandleSeries.setData(empty ? [] : candleData);
    chartMaSeries.ma7.setData(empty ? [] : ma7Data);
    chartMaSeries.ma25.setData(empty ? [] : ma25Data);
    chartMaSeries.ma99.setData(empty ? [] : ma99Data);
    chartVolumeSeries.setData(empty ? [] : volumeData);
    chartSeries = isIntraday ? chartAreaSeries : chartCandleSeries;

    var intradayTime = isIntraday || chart.period === '1s' || chart.period === '15m'
      || chart.period === '1h' || chart.period === '4h';
    chartInstance.applyOptions({
      timeScale: {
        timeVisible: intradayTime,
        secondsVisible: chart.period === '1s',
        barSpacing: chart.period === '1w' ? 20 : 8,
        rightOffset: 4
      }
    });
    chartDataKey = chart.signature;
    chartMetrics.updates += 1;
    if (!empty) {
      chartInstance.timeScale().fitContent();
      if (chart.visibleCount > 0 && chart.count > chart.visibleCount) {
        chartInstance.timeScale().setVisibleLogicalRange({
          from: chart.count - chart.visibleCount,
          to: chart.count - 1
        });
      }
    }
    scheduleVolumeOverlay();
    resetChartHover();
  }

  function captureFocus() {
    if (!appRoot || !document.activeElement || !appRoot.contains(document.activeElement)) return null;
    var el = document.activeElement;
    var attrs = ['data-ui-action', 'data-tab', 'data-action'];
    for (var i = 0; i < attrs.length; i++) {
      if (el.hasAttribute(attrs[i])) {
        var marker = { attr: attrs[i], value: el.getAttribute(attrs[i]) };
        if (attrs[i] === 'data-ui-action') {
          if (marker.value === 'select-asset') {
            marker.keyAttr = 'data-asset-key';
            marker.keyValue = el.getAttribute('data-asset-key');
          } else if (marker.value === 'set-selector-tab') {
            marker.keyAttr = 'data-selector-tab';
            marker.keyValue = el.getAttribute('data-selector-tab');
          } else if (marker.value === 'set-period') {
            marker.keyAttr = 'data-period';
            marker.keyValue = el.getAttribute('data-period');
          } else if (marker.value === 'set-sort') {
            marker.keyAttr = 'data-sort-key';
            marker.keyValue = el.getAttribute('data-sort-key');
          } else if (marker.value === 'select-asset-stock') {
            marker.keyAttr = 'data-asset-id';
            marker.keyValue = el.getAttribute('data-asset-id');
          } else if (marker.value === 'select-asset-land') {
            marker.keyAttr = 'data-parcel-id';
            marker.keyValue = el.getAttribute('data-parcel-id');
          } else if (marker.value === 'select-loan-contract') {
            marker.keyAttr = 'data-contract-id';
            marker.keyValue = el.getAttribute('data-contract-id');
          } else if (marker.value === 'select-valuation-land') {
            marker.keyAttr = 'data-parcel-id';
            marker.keyValue = el.getAttribute('data-parcel-id');
          } else if (marker.value === 'set-save-tab') {
            marker.keyAttr = 'data-save-tab';
            marker.keyValue = el.getAttribute('data-save-tab');
          } else if (marker.value === 'load-save-slot') {
            marker.keyAttr = 'data-save-slot-id';
            marker.keyValue = el.getAttribute('data-save-slot-id');
          }
        }
        return marker;
      }
    }
    return null;
  }

  function restoreFocus(marker) {
    if (!marker) return;
    var nodes = appRoot.querySelectorAll('[' + marker.attr + ']');
    for (var i = 0; i < nodes.length; i++) {
      var matches = nodes[i].getAttribute(marker.attr) === marker.value;
      if (matches && marker.keyAttr) {
        matches = nodes[i].getAttribute(marker.keyAttr) === marker.keyValue;
      }
      if (matches && !nodes[i].disabled) {
        try { nodes[i].focus({ preventScroll: true }); } catch (_) { nodes[i].focus(); }
        return;
      }
    }
  }

  function renderApp() {
    if (!appRoot || !G.render || typeof G.render.app !== 'function') return;
    try {
      var marker = captureFocus();
      appRoot.innerHTML = G.render.app(gameState, uiNotice, activeView, overviewUi);
      if (isEngineMulti() && saveUi.open && typeof G.render.saveDialog === 'function') {
        appRoot.insertAdjacentHTML('beforeend', G.render.saveDialog(gameState, saveUi));
      }
      var v2State = !!(G.overviewSource && typeof G.overviewSource.isV2State === 'function'
        && G.overviewSource.isV2State(gameState));
      var multiState = !!(G.overviewSource && typeof G.overviewSource.isMultiState === 'function'
        && G.overviewSource.isMultiState(gameState));
      var terminal = activeView === 'overview' && ((v2State || multiState)
        ? !gameState.ended
        : (!gameState.over && !gameState.flags.interestShort));
      var stockChartMode = activeView === 'stocks' && multiState && !gameState.ended
        && overviewUi.stockSubtab !== 'company';
      appRoot.setAttribute('data-shell', terminal ? 'overview' : 'page');
      if (terminal) {
        var model = G.overview.buildModel(gameState, overviewUi);
        overviewUi = model.ui;
        applyOverviewChart(model);
      } else if (stockChartMode) {
        var stockKey = overviewUi.stockSelected;
        var rt = G.engineV2Mode ? G.engineV2Mode.multiRuntime() : null;
        if (rt) {
          var v = rt.getView(gameState);
          var hasKey = stockKey && v.markets.some(function (m) { return m.assetId === stockKey && m.listed !== false; });
          if (!hasKey) {
            var pref = v.markets.find(function (m) { return m.assetId === '8058' && m.listed !== false; })
              || v.markets.find(function (m) { return m.listed !== false; });
            stockKey = pref ? pref.assetId : null;
          }
          if (stockKey) {
            overviewUi.stockSelected = stockKey;
            var stockModel = G.overview.buildModel(gameState, Object.assign({}, overviewUi, {
              selectedAsset: stockKey,
              selectorTab: 'stocks'
            }));
            applyOverviewChart(stockModel);
          }
        }
      }
      var isLandRoute = activeView === 'land' && multiState && !gameState.ended;
      if (typeof document !== 'undefined' && document.body) {
        document.body.classList.toggle('is-land-view', !!isLandRoute);
      }
      if (!isLandRoute && G.landMap3d && typeof G.landMap3d.setActive === 'function') {
        G.landMap3d.setActive(false);
      }
      if (isLandRoute && G.landMap3d) {
        var landHost = appRoot.querySelector('#land-3d-canvas-host');
        var landPins = appRoot.querySelector('#land-3d-pins');
        var landRt = G.engineV2Mode ? G.engineV2Mode.multiRuntime() : null;
        if (landHost && landPins && landRt) {
          var landView = landRt.getView(gameState);
          var selLand = overviewUi.landSelected || (landView.land[0] ? landView.land[0].parcelId : null);
          overviewUi.landSelected = selLand;
          G.landMap3d.mount(landHost, landPins, landView.land, selLand, function (parcelId, shouldFocus) {
            overviewUi.landSelected = parcelId;
            uiNotice = '';
            renderApp();
            if (shouldFocus && G.landMap3d) G.landMap3d.focusParcel(parcelId);
          });
        }
      }
      restoreFocus(marker);
    } catch (error) {
      console.error(error);
      appRoot.textContent = '渲染失败：' + (error && error.message ? error.message : error);
    }
  }

  function readNumber(id) {
    var input = document.getElementById(id);
    if (!input) return NaN;
    return input.value === '' ? NaN : Number(input.value);
  }

  function readValue(id) {
    var input = document.getElementById(id);
    return input ? input.value : '';
  }

  function applyResult(result) {
    if (!result || !result.ok) {
      uiNotice = result && result.msg ? result.msg : '操作失败';
      renderApp();
      return;
    }
    gameState = result.state;
    uiNotice = '';
    renderApp();
  }

  function nextEngineV2CommandId() {
    engineV2CommandSeq += 1;
    return 'ui-v2-' + Date.now().toString(36) + '-' + engineV2CommandSeq;
  }

  // v2 month advance: the ONLY mutation path for the preview is
  // EngineV2.dispatch(state, {type:'AdvanceMonth', commandId, expectedRevision}, state.revision).
  function settleEngineV2Month() {
    var rt = G.engineV2Mode ? G.engineV2Mode.runtime() : null;
    if (!rt) {
      uiNotice = '新引擎运行时未加载，无法结算。';
      renderApp();
      return;
    }
    if (gameState.ended) {
      uiNotice = '本局已结束，不能继续结算。';
      renderApp();
      return;
    }
    var command = {
      type: 'AdvanceMonth',
      commandId: nextEngineV2CommandId(),
      expectedRevision: gameState.revision
    };
    try {
      var result = rt.dispatch(gameState, command, gameState.revision);
      if (!result || !result.ok) {
        uiNotice = G.engineV2Mode.formatError(result && result.error
          ? result.error : { code: 'UNKNOWN', message: 'dispatch 返回了无效结果' });
        if (result && result.state) gameState = result.state;
        renderApp();
        return;
      }
      gameState = result.state;
      uiNotice = '';
      renderApp();
    } catch (error) {
      console.error(error);
      uiNotice = '新引擎结算异常：' + (error && error.message ? error.message : error);
      renderApp();
    }
  }

  function nextMultiCommandId() {
    engineV2CommandSeq += 1;
    return 'ui-multi-' + Date.now().toString(36) + '-' + engineV2CommandSeq;
  }

  // Multi-asset engine mutation path: ALL browser state changes go exclusively
  // through EngineMulti.dispatch(state, command, expectedRevision).
  function dispatchMultiCommand(commandBody) {
    var rt = G.engineV2Mode ? G.engineV2Mode.multiRuntime() : null;
    if (!rt) {
      uiNotice = '多资产新引擎运行时未加载，无法执行操作。';
      renderApp();
      return false;
    }
    var command = Object.assign({}, commandBody, {
      commandId: nextMultiCommandId(),
      expectedRevision: gameState.revision
    });
    try {
      var result = rt.dispatch(gameState, command, gameState.revision);
      if (!result || !result.ok) {
        uiNotice = G.engineV2Mode.formatError(result && result.error
          ? result.error : { code: 'UNKNOWN', message: 'dispatch 返回了无效结果' });
        if (result && result.state) gameState = result.state;
        renderApp();
        return false;
      }
      gameState = result.state;
      uiNotice = '';
      renderApp();
      return true;
    } catch (error) {
      console.error(error);
      uiNotice = '新引擎执行异常：' + (error && error.message ? error.message : error);
      renderApp();
      return false;
    }
  }

  function wanInputToYen(id) {
    var wan = readNumber(id);
    if (!Number.isFinite(wan) || wan <= 0) return NaN;
    return Math.round(wan * 10000);
  }

  function nextSaveSlotId() {
    saveSlotSeq += 1;
    return 'save-slot-' + saveSlotSeq;
  }

  function saveErrorMessage(error) {
    if (error && error.code && G.engineV2Mode && typeof G.engineV2Mode.formatError === 'function') {
      return G.engineV2Mode.formatError(error);
    }
    return error && error.message ? error.message : String(error);
  }

  function closeSaveDialog() {
    saveUi.open = false;
    saveUi.notice = '';
    renderApp();
    var trigger = appRoot && appRoot.querySelector('[data-ui-action="open-save-dialog"]');
    if (trigger) trigger.focus();
  }

  function focusSaveDialog() {
    if (!appRoot) return;
    var target = saveUi.tab === 'load'
      ? appRoot.querySelector('[data-ui-action="pick-save-files"]')
      : appRoot.querySelector('#save-slot-name');
    if (target) target.focus();
  }

  function saveSlotFromText(rt, text, fallbackName) {
    var decoded = G.engineV2Mode.decodeSaveFile(text);
    var view = rt.getView(decoded.state);
    return {
      id: nextSaveSlotId(),
      name: decoded.slotName || fallbackName || '未命名存档',
      savedAt: decoded.savedAt,
      round: Math.min(view.turnIndex + 1, view.totalTurns),
      totalTurns: view.totalTurns,
      monthLabel: view.monthLabel,
      netWorthYen: view.netWorthYen,
      scenarioId: view.scenarioId,
      text: text
    };
  }

  function saveFileName(slotName, view) {
    var safe = String(slotName || 'save')
      .replace(/[\x00-\x1f\\/:*?"<>|]+/g, '-')
      .trim()
      .slice(0, 30) || 'save';
    var round = Math.min(view.turnIndex + 1, view.totalTurns);
    return 'bubble-save-r' + round + '-' + view.monthLabel + '-' + safe + '.json';
  }

  function downloadTextFile(fileName, text) {
    var blob = new Blob([text], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 0);
  }

  function exportSaveToFile() {
    var rt = G.engineV2Mode ? G.engineV2Mode.multiRuntime() : null;
    if (!rt) {
      saveUi.notice = '多资产引擎未加载，无法存档。';
      renderApp();
      return;
    }
    try {
      var view = rt.getView(gameState);
      var round = Math.min(view.turnIndex + 1, view.totalTurns);
      var slotName = (saveUi.slotName || '').trim().slice(0, 40) || ('第' + round + '回合 ' + view.monthLabel);
      var text = G.engineV2Mode.encodeSaveFile(gameState, slotName, new Date().toISOString());
      downloadTextFile(saveFileName(slotName, view), text);
      saveUi.slots.push(saveSlotFromText(rt, text, slotName));
      saveUi.slotName = '';
      saveUi.notice = '已导出「' + slotName + '」的 JSON 存档文件。';
    } catch (error) {
      saveUi.notice = '存档失败：' + saveErrorMessage(error);
    }
    renderApp();
  }

  function importSaveFiles(rt, fileList) {
    var files = [];
    for (var i = 0; i < fileList.length; i++) files.push(fileList[i]);
    if (!files.length) return;
    Promise.all(files.map(function (file) {
      return file.text().then(function (text) {
        try {
          return { ok: true, slot: saveSlotFromText(rt, text, file.name) };
        } catch (error) {
          return { ok: false, message: file.name + '：' + saveErrorMessage(error) };
        }
      }, function () {
        return { ok: false, message: file.name + '：读取失败' };
      });
    })).then(function (results) {
      var errors = [];
      var added = 0;
      for (var j = 0; j < results.length; j++) {
        if (results[j].ok) {
          saveUi.slots.push(results[j].slot);
          added += 1;
        } else {
          errors.push(results[j].message);
        }
      }
      if (added > 0) {
        saveUi.notice = '已载入 ' + added + ' 个存档文件' + (errors.length ? '；' + errors.join('；') : '。');
      } else {
        saveUi.notice = '读取失败：' + errors.join('；');
      }
      saveUi.tab = 'load';
      renderApp();
    });
  }

  function pickSaveFiles() {
    var rt = G.engineV2Mode ? G.engineV2Mode.multiRuntime() : null;
    if (!rt) {
      saveUi.notice = '多资产引擎未加载，无法读档。';
      renderApp();
      return;
    }
    if (typeof document === 'undefined') return;
    var input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.multiple = true;
    input.addEventListener('change', function () {
      importSaveFiles(rt, input.files);
    });
    input.click();
  }

  function loadSaveSlot(slotId) {
    var slot = null;
    for (var i = 0; i < saveUi.slots.length; i++) {
      if (saveUi.slots[i].id === slotId) {
        slot = saveUi.slots[i];
        break;
      }
    }
    if (!slot) {
      saveUi.notice = '未找到该存档位。';
      renderApp();
      return;
    }
    if (typeof window.confirm === 'function'
      && !window.confirm('读取「' + slot.name + '」会覆盖当前进度，继续？')) {
      return;
    }
    try {
      var decoded = G.engineV2Mode.decodeSaveFile(slot.text);
      gameState = decoded.state;
      overviewUi = G.overview.defaultUi(gameState);
      activeView = 'overview';
      uiNotice = '';
      saveUi.open = false;
      saveUi.notice = '';
      renderApp();
      var trigger = appRoot && appRoot.querySelector('[data-ui-action="open-save-dialog"]');
      if (trigger) trigger.focus();
    } catch (error) {
      saveUi.notice = '读档失败：' + saveErrorMessage(error);
      renderApp();
    }
  }

  function handleMultiAction(action) {
    switch (action) {
      case 'settleTurn':
        dispatchMultiCommand({ type: 'AdvanceMonth' });
        return;
      case 'buyStock':
        if (dispatchMultiCommand({
          type: 'BuyAsset',
          assetId: readValue('stock-ticker'),
          qty: readNumber('stock-qty')
        })) {
          overviewUi.stockQty = 0;
        }
        return;
      case 'sellStock':
        if (dispatchMultiCommand({
          type: 'SellAsset',
          assetId: readValue('stock-ticker'),
          qty: readNumber('stock-qty')
        })) {
          overviewUi.stockQty = 0;
        }
        return;
      case 'buyLand':
        dispatchMultiCommand({
          type: 'BuyLand',
          parcelId: readValue('land-buy-id')
        });
        return;
      case 'sellLand':
        dispatchMultiCommand({
          type: 'SellLand',
          parcelId: readValue('land-sell-id')
        });
        return;
      case 'sellLandService':
        dispatchMultiCommand({
          type: 'ExecuteService',
          productId: 'B-003',
          parcelId: readValue('land-sell-id')
        });
        return;
      case 'revalueLand':
        dispatchMultiCommand({
          type: 'RevalueLand',
          parcelId: readValue('land-revalue-id')
        });
        return;
      case 'buyOwnShares':
        dispatchMultiCommand({
          type: 'BuyOwnShares',
          qty: readNumber('own-share-qty')
        });
        return;
      case 'sellOwnShares':
        dispatchMultiCommand({
          type: 'SellOwnShares',
          qty: readNumber('own-share-qty')
        });
        return;
      case 'borrow':
        dispatchMultiCommand({
          type: 'Borrow',
          productId: readValue('loan-product-id'),
          amountYen: wanInputToYen('loan-borrow-amount')
        });
        return;
      case 'repay':
        dispatchMultiCommand({
          type: 'Repay',
          contractId: readValue('loan-repay-contract'),
          amountYen: wanInputToYen('loan-repay-amount')
        });
        return;
      case 'repayFull': {
        var contractId = readValue('loan-repay-contract');
        var rt = G.engineV2Mode ? G.engineV2Mode.multiRuntime() : null;
        if (!rt || !contractId) {
          uiNotice = '未选择可结清的合同。';
          renderApp();
          return;
        }
        var view = rt.getView(gameState);
        var target = null;
        for (var i = 0; i < view.contracts.length; i++) {
          if (view.contracts[i].contractId === contractId) {
            target = view.contracts[i];
            break;
          }
        }
        if (!target || target.status === 'closed') {
          uiNotice = '所选合同不存在或已结清。';
          renderApp();
          return;
        }
        dispatchMultiCommand({
          type: 'Repay',
          contractId: contractId,
          amountYen: target.principalYen + target.unpaidInterestYen
        });
        return;
      }
      case 'restart':
        gameState = G.engineV2Mode.createMultiInitialState();
        uiNotice = '';
        activeView = 'overview';
        overviewUi = G.overview.defaultUi(gameState);
        renderApp();
        return;
      default:
        uiNotice = '未知操作：' + action;
        renderApp();
    }
  }

  function handleAction(action) {
    if (isEngineMulti()) {
      handleMultiAction(action);
      return;
    }
    if (isEngineV2()) {
      if (action === 'settleTurn') { settleEngineV2Month(); return; }
      if (action === 'restart') {
        gameState = G.engineV2Mode.createInitialState();
        uiNotice = '';
        activeView = 'overview';
        overviewUi = G.overview.defaultUi(gameState);
        renderApp();
        return;
      }
      // The legacy action layer must never run against a v2 state.
      uiNotice = '新引擎预览当前只支持总览与月度结算；该操作尚未接入。';
      renderApp();
      return;
    }
    switch (action) {
      case 'buyLand':
        applyResult(G.actions.buyLand(gameState, readValue('land-buy-id')));
        break;
      case 'sellLand':
        applyResult(G.actions.sellLand(gameState, readValue('land-sell-id')));
        break;
      case 'borrow':
        applyResult(G.actions.borrow(gameState, readNumber('borrow-amount')));
        break;
      case 'repay':
        applyResult(G.actions.repay(gameState, readNumber('repay-amount')));
        break;
      case 'buyStock':
        applyResult(G.actions.buyStock(gameState, readValue('stock-ticker'), readNumber('stock-qty')));
        break;
      case 'sellStock':
        applyResult(G.actions.sellStock(gameState, readValue('stock-ticker'), readNumber('stock-qty')));
        break;
      case 'settleTurn':
        applyResult(G.actions.settleTurn(gameState));
        break;
      case 'borrowToPay':
        applyResult(G.actions.borrowToPay(gameState));
        break;
      case 'defaultInterest':
        applyResult(G.actions.defaultInterest(gameState));
        break;
      case 'restart':
        gameState = S.initState(B.defaultSeed);
        uiNotice = '';
        activeView = 'overview';
        overviewUi = G.overview.defaultUi();
        renderApp();
        break;
    }
  }

  function isKnownView(view) {
    if (!G.render.views) return false;
    for (var i = 0; i < G.render.views.length; i++) {
      if (G.render.views[i].id === view) return true;
    }
    return false;
  }

  function refreshAssetList() {
    var model = G.overview.buildModel(gameState, overviewUi);
    overviewUi = model.ui;
    var list = appRoot.querySelector('[data-asset-list]');
    if (list) list.innerHTML = G.render.overviewAssetRows(model.selector, model.header && model.header.engineMulti === true);
    var box = appRoot.querySelector('.asset-search');
    if (box) box.classList.toggle('has-query', model.selector.hasQuery);
    var clear = appRoot.querySelector('.asset-search-clear');
    if (clear) clear.hidden = !model.selector.hasQuery;
  }

  function updateStockOrderEstimate(qtyValue) {
    var qty = Number(qtyValue);
    var valid = Number.isInteger(qty) && qty > 0;
    overviewUi.stockQty = valid ? qty : 0;
    var multiRt = G.engineV2Mode ? G.engineV2Mode.multiRuntime() : null;
    if (!multiRt || !isEngineMulti() || !appRoot) return;
    var curStockId = readValue('stock-ticker') || overviewUi.stockSelected;
    var v = multiRt.getView(gameState);
    var mkt = v.markets.find(function (m) { return m.assetId === curStockId; });
    if (!mkt) return;
    var amountEl = appRoot.querySelector('[data-stock-est-amount]');
    var taxEl = appRoot.querySelector('[data-stock-est-tax]');
    if (amountEl) {
      if (valid) {
        var amountYen = qty * mkt.priceYen;
        amountEl.textContent = G.overview.formatNumber(Math.round((amountYen / 10000) * 100) / 100) + ' 万元';
      } else {
        amountEl.textContent = '—';
      }
    }
    if (taxEl) {
      if (valid) {
        var taxYen = Math.ceil(qty * mkt.priceYen * 0.01);
        taxEl.textContent = '¥' + G.overview.formatNumber(taxYen);
      } else {
        taxEl.textContent = '—';
      }
    }
  }

  function onAppInput(event) {
    var target = event.target;
    if (!target || !target.matches || !appRoot || !appRoot.contains(target)) return;
    if (target.matches('[data-save-slot-name]')) {
      saveUi.slotName = target.value;
      return;
    }
    if (target.matches('[data-asset-search]')) {
      overviewUi.query = target.value;
      refreshAssetList();
      return;
    }
    if (target.matches('#stock-qty')) {
      updateStockOrderEstimate(target.value);
      return;
    }
    if (target.matches('[data-stock-picker-search]')) {
      overviewUi.stockPickerQuery = target.value;
      var caretPos = target.selectionStart;
      renderApp();
      var nextInput = appRoot.querySelector('[data-stock-picker-search]');
      if (nextInput) {
        nextInput.focus();
        try { nextInput.setSelectionRange(caretPos, caretPos); } catch (_) {}
      }
    }
  }

  function onAppChange(event) {
    var target = event.target;
    if (!target || !target.matches || !appRoot || !appRoot.contains(target)) return;
    if (target.matches('#valuation-revalue-parcel, #valuation-disclose-parcel')) {
      if (!target.value) return;
      overviewUi.valuationLandSelected = target.value;
      uiNotice = '';
      renderApp();
    }
  }

  function handleUiAction(target) {
    var uiAction = target.getAttribute('data-ui-action');
    if (!uiAction) return false;
    try {
      switch (uiAction) {
        case 'open-save-dialog':
          if (!isEngineMulti()) return true;
          saveUi.open = true;
          saveUi.notice = '';
          renderApp();
          focusSaveDialog();
          return true;
        case 'close-save-dialog':
          closeSaveDialog();
          return true;
        case 'set-save-tab':
          saveUi.tab = target.getAttribute('data-save-tab') === 'load' ? 'load' : 'save';
          saveUi.notice = '';
          renderApp();
          return true;
        case 'export-save-file':
          exportSaveToFile();
          return true;
        case 'pick-save-files':
          pickSaveFiles();
          return true;
        case 'load-save-slot':
          loadSaveSlot(target.getAttribute('data-save-slot-id'));
          return true;
        case 'toggle-stock-picker': {
          overviewUi.stockPickerOpen = !overviewUi.stockPickerOpen;
          if (!overviewUi.stockPickerOpen) overviewUi.stockPickerQuery = '';
          renderApp();
          if (overviewUi.stockPickerOpen && appRoot) {
            var searchEl = appRoot.querySelector('[data-stock-picker-search]');
            if (searchEl) searchEl.focus();
          }
          return true;
        }
        case 'set-stock-subtab': {
          var subtab = target.getAttribute('data-subtab');
          if (subtab !== 'price' && subtab !== 'company') return true;
          overviewUi.stockSubtab = subtab;
          overviewUi.stockPickerOpen = false;
          renderApp();
          return true;
        }
        case 'toggle-stock-fav': {
          var favKey = target.getAttribute('data-asset-key');
          if (!favKey) return true;
          if (!overviewUi.stockFavorites) overviewUi.stockFavorites = {};
          overviewUi.stockFavorites[favKey] = !overviewUi.stockFavorites[favKey];
          renderApp();
          return true;
        }
        case 'select-land': {
          var parcelId = target.getAttribute('data-parcel-id');
          if (!parcelId) return true;
          overviewUi.landSelected = parcelId;
          uiNotice = '';
          renderApp();
          if (G.landMap3d) G.landMap3d.focusParcel(parcelId);
          return true;
        }
        case 'select-asset-stock': {
          var heldStockId = target.getAttribute('data-asset-id');
          if (!heldStockId) return true;
          overviewUi.assetStockSelected = heldStockId;
          overviewUi.assetViewerKind = 'stock';
          uiNotice = '';
          renderApp();
          return true;
        }
        case 'select-asset-land': {
          var heldParcelId = target.getAttribute('data-parcel-id');
          if (!heldParcelId) return true;
          overviewUi.assetLandSelected = heldParcelId;
          overviewUi.assetViewerKind = 'land';
          uiNotice = '';
          renderApp();
          return true;
        }
        case 'select-asset-own': {
          overviewUi.assetViewerKind = 'own';
          uiNotice = '';
          renderApp();
          return true;
        }
        case 'select-valuation-land': {
          var valuationParcelId = target.getAttribute('data-parcel-id');
          if (!valuationParcelId) return true;
          overviewUi.valuationLandSelected = valuationParcelId;
          uiNotice = '';
          renderApp();
          return true;
        }
        case 'revalue-land-direct': {
          var revalueParcelId = target.getAttribute('data-parcel-id');
          if (!revalueParcelId) return true;
          dispatchMultiCommand({ type: 'RevalueLand', parcelId: revalueParcelId });
          return true;
        }
        case 'select-loan-contract': {
          var selectedContractId = target.getAttribute('data-contract-id');
          if (!selectedContractId) return true;
          overviewUi.loanContractSelected = selectedContractId;
          uiNotice = '';
          renderApp();
          return true;
        }
        case 'set-land-district': {
          var dist = target.getAttribute('data-district');
          if (!dist) return true;
          overviewUi.landDistrict = dist;
          renderApp();
          return true;
        }
        case 'fly-land-preset': {
          var preset = target.getAttribute('data-preset');
          if (preset && G.landMap3d) G.landMap3d.flyPreset(preset);
          return true;
        }
        case 'select-stock': {
          var stockId = target.getAttribute('data-asset-key');
          if (!stockId) return true;
          overviewUi.stockSelected = stockId;
          overviewUi.stockQty = 0;
          overviewUi.stockPickerOpen = false;
          overviewUi.stockPickerQuery = '';
          uiNotice = '';
          renderApp();
          return true;
        }
        case 'set-stock-side': {
          var side = target.getAttribute('data-side');
          if (side !== 'buy' && side !== 'sell') return true;
          overviewUi.stockSide = side;
          overviewUi.stockQty = 0;
          uiNotice = '';
          renderApp();
          return true;
        }
        case 'set-stock-pct': {
          var pctVal = Number(target.getAttribute('data-pct'));
          if (!Number.isFinite(pctVal) || pctVal <= 0 || pctVal > 100) return true;
          var multiRtPct = G.engineV2Mode ? G.engineV2Mode.multiRuntime() : null;
          if (!multiRtPct || !isEngineMulti()) return true;
          var pctView = multiRtPct.getView(gameState);
          var curStockId = readValue('stock-ticker') || overviewUi.stockSelected;
          var curMkt = pctView.markets.find(function (m) { return m.assetId === curStockId; });
          var curPos = pctView.positions.find(function (p) { return p.assetId === curStockId; });
          if (!curMkt || !curPos) return true;
          var curSide = overviewUi.stockSide === 'sell' ? 'sell' : 'buy';
          var maxQty = curSide === 'buy'
            ? (curMkt.priceYen > 0 ? Math.floor(pctView.cashYen / curMkt.priceYen) : 0)
            : curPos.qty;
          var computed = Math.floor((maxQty * pctVal) / 100);
          overviewUi.stockQty = computed;
          renderApp();
          return true;
        }
        case 'select-asset': {
          var key = target.getAttribute('data-asset-key');
          var group = G.overview.groupOf(gameState, key);
          if (!group) return true;
          overviewUi.selectedAsset = key;
          overviewUi.selectorTab = group;
          uiNotice = '';
          renderApp();
          return true;
        }
        case 'set-selector-tab': {
          var selectorTab = target.getAttribute('data-selector-tab');
          var availableTabs = G.overview.getTabs(gameState);
          var tabKnown = false;
          for (var ti = 0; ti < availableTabs.length; ti++) {
            if (availableTabs[ti].id === selectorTab) tabKnown = true;
          }
          if (!tabKnown) return true;
          overviewUi.selectorTab = selectorTab;
          if (G.overview.groupOf(gameState, overviewUi.selectedAsset) !== selectorTab) {
            overviewUi.selectedAsset = G.overview.defaultAsset(gameState, selectorTab);
          }
          overviewUi.query = '';
          uiNotice = '';
          renderApp();
          return true;
        }
        case 'set-period': {
          var period = target.getAttribute('data-period');
          var known = false;
          var periods = G.overview.getPeriods(gameState);
          for (var i = 0; i < periods.length; i++) {
            if (periods[i].id === period) known = true;
          }
          if (!known) return true;
          overviewUi.period = period;
          uiNotice = '';
          renderApp();
          return true;
        }
        case 'set-sort': {
          var sortKey = target.getAttribute('data-sort-key');
          if (sortKey !== 'name' && sortKey !== 'price' && sortKey !== 'change') return true;
          if (overviewUi.sortKey === sortKey) {
            overviewUi.sortDir = overviewUi.sortDir === 'asc' ? 'desc' : 'asc';
          } else {
            overviewUi.sortKey = sortKey;
            overviewUi.sortDir = 'asc';
          }
          renderApp();
          return true;
        }
        case 'clear-query': {
          overviewUi.query = '';
          refreshAssetList();
          var searchInput = appRoot.querySelector('[data-asset-search]');
          if (searchInput) {
            searchInput.value = '';
            searchInput.focus();
            try { searchInput.setSelectionRange(0, 0); } catch (_) {}
          }
          return true;
        }
        case 'toggle-news':
          overviewUi.newsExpanded = !overviewUi.newsExpanded;
          renderApp();
          return true;
        case 'mark-news':
          if (isEngineMulti()) {
            dispatchMultiCommand({
              type: 'MarkNewsRead',
              newsId: target.getAttribute('data-news-id')
            });
            return true;
          }
          if (isEngineV2()) {
            uiNotice = '新引擎预览的消息是只读引擎事件，已读状态不可更改。';
            renderApp();
            return true;
          }
          applyResult(G.actions.markNewsRead(gameState, target.getAttribute('data-news-id')));
          return true;
        case 'mark-all-news':
          if (isEngineMulti()) {
            var multiRt = G.engineV2Mode ? G.engineV2Mode.multiRuntime() : null;
            if (multiRt) {
              var newsList = multiRt.getView(gameState).news || [];
              for (var ni = 0; ni < newsList.length; ni++) {
                if (!newsList[ni].read) {
                  if (!dispatchMultiCommand({ type: 'MarkNewsRead', newsId: newsList[ni].id })) break;
                }
              }
            }
            return true;
          }
          if (isEngineV2()) {
            uiNotice = '新引擎预览的消息是只读引擎事件，已读状态不可更改。';
            renderApp();
            return true;
          }
          applyResult(G.actions.markAllNewsRead(gameState));
          return true;
      }
    } catch (error) {
      console.error(error);
      uiNotice = '操作失败：' + (error && error.message ? error.message : error);
      renderApp();
      return true;
    }
    return false;
  }

  function onAppClick(event) {
    if (saveUi.open && event.target && event.target.getAttribute
      && event.target.getAttribute('data-save-dialog-backdrop') !== null) {
      closeSaveDialog();
      return;
    }
    var target = event.target && event.target.closest
      ? event.target.closest('[data-action],[data-tab],[data-ui-action]')
      : null;
    if (!target || !appRoot.contains(target)) {
      if (overviewUi.stockPickerOpen && !(event.target && event.target.closest && event.target.closest('[data-stock-picker-popover]'))) {
        overviewUi.stockPickerOpen = false;
        overviewUi.stockPickerQuery = '';
        renderApp();
      }
      return;
    }

    var tab = target.getAttribute('data-tab');
    if (tab) {
      if (!isKnownView(tab)) return;
      activeView = tab;
      uiNotice = '';
      renderApp();
      return;
    }

    if (handleUiAction(target)) return;

    try {
      handleAction(target.getAttribute('data-action'));
    } catch (error) {
      console.error(error);
      uiNotice = '操作失败：' + (error && error.message ? error.message : error);
      renderApp();
    }
  }

  function boot() {
    if (typeof document === 'undefined') return;
    appRoot = document.getElementById('app');
    if (!appRoot) return;
    appRoot.addEventListener('click', onAppClick);
    appRoot.addEventListener('input', onAppInput);
    appRoot.addEventListener('change', onAppChange);
    window.addEventListener('resize', resizeChart);
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && saveUi.open) closeSaveDialog();
    });
    renderApp();
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', boot);
    } else {
      boot();
    }
  }

  G.main = {
    phase: '4',
    getEngineMode: function () {
      return engineV2Mode;
    },
    getState: function () {
      return gameState;
    },
    getUi: function () {
      return G.overview.normalizeUi(overviewUi, gameState);
    },
    getHoverInfo: function () {
      return chartHoverDebug;
    },
    getChartInfo: function () {
      var chart = chartRenderState;
      var panes = chartInstance ? chartInstance.panes() : [];
      var paneCount = panes.length;
      var pricePaneSeries = paneCount > 0 ? panes[0].getSeries().length : 0;
      var volumePaneSeries = paneCount > 1 ? panes[1].getSeries().length : 0;
      var paneHeights = panes.map(function (pane) { return pane.getHeight(); });
      var stretchFactors = panes.map(function (pane) { return pane.getStretchFactor(); });
      var range = null;
      var priceAxisWidth = null;
      var volumeAxisWidth = null;
      try { range = chartInstance ? chartInstance.timeScale().getVisibleLogicalRange() : null; } catch (_) {}
      try { priceAxisWidth = chartInstance ? chartInstance.priceScale('right', 0).width() : null; } catch (_) {}
      try { volumeAxisWidth = paneCount > 1 ? chartInstance.priceScale('right', 1).width() : null; } catch (_) {}
      var overlayTop = null;
      var overlayHeight = null;
      try {
        var stageEl = appRoot && appRoot.querySelector('.chart-stage');
        if (stageEl) {
          overlayTop = parseFloat(stageEl.style.getPropertyValue('--volume-top')) || null;
          overlayHeight = parseFloat(stageEl.style.getPropertyValue('--volume-height')) || null;
        }
      } catch (_) {}
      return {
        created: chartMetrics.created,
        mounts: chartMetrics.mounts,
        updates: chartMetrics.updates,
        seriesCreated: chartMetrics.seriesCreated,
        dataKey: chartDataKey,
        hasInstance: !!chartInstance,
        hostMounted: !!(chartHost && chartHost.isConnected),
        paneCount: paneCount,
        volumePaneIndex: 1,
        priceSeriesCount: pricePaneSeries,
        volumeSeriesCount: volumePaneSeries,
        mode: chart ? chart.kind : null,
        period: chart ? chart.period : null,
        records: chart ? chart.count : 0,
        ma7Points: chart ? chart.records.filter(function (r) { return r.ma7 != null; }).length : 0,
        ma25Points: chart ? chart.records.filter(function (r) { return r.ma25 != null; }).length : 0,
        ma99Points: chart ? chart.records.filter(function (r) { return r.ma99 != null; }).length : 0,
        hasVolumeSeries: !!chartVolumeSeries,
        hasCandleSeries: !!chartCandleSeries,
        hasAreaSeries: !!chartAreaSeries,
        charts: {
          created: chartMetrics.created,
          panes: paneCount,
          updates: chartMetrics.updates,
          pricePaneSeries: pricePaneSeries,
          volumePaneSeries: volumePaneSeries,
          priceSeriesCreated: chartMetrics.priceSeriesCreated,
          volumeSeriesCreated: chartMetrics.volumeSeriesCreated,
          totalSeriesCreated: chartMetrics.seriesCreated,
          hostMounted: !!(chartHost && chartHost.isConnected),
          paneHeights: paneHeights,
          stretchFactors: stretchFactors,
          overlayTop: overlayTop,
          overlayHeight: overlayHeight,
          range: range,
          priceAxisWidth: priceAxisWidth,
          volumeAxisWidth: volumeAxisWidth,
          pricePaneHasHistogram: false,
          volumePaneHasHistogram: true,
          version: window.LightweightCharts && window.LightweightCharts.version
            ? window.LightweightCharts.version() : null
        }
      };
    }
  };
})(window.Game = window.Game || {});
