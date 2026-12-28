(function (G) {
  'use strict';

  var B = G.balance;
  var S = G.state;
  var sim = G.sim;
  var O = G.overview;

  var VIEWS = [
    { id: 'overview', label: '总览' },
    { id: 'assets', label: '资产' },
    { id: 'stocks', label: '股票' },
    { id: 'land', label: '地产' },
    { id: 'loans', label: '贷款' },
    { id: 'valuation', label: '地产公示' }
  ];
  var R = {};

  // This file only turns state into HTML. It does not calculate financial
  // values and it does not touch the DOM.
  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatNumber(value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return String(value);
    return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function num(value) {
    return esc(formatNumber(value));
  }

  function pct(valueBp) {
    if (sim && typeof sim.formatBpPercent === 'function') {
      return esc(sim.formatBpPercent(valueBp));
    }
    return esc(O.formatBpPercent(valueBp, 2));
  }

  function roundOf(state) {
    return state.env && state.env.round
      ? state.env.round
      : Math.min(state.t + 1, B.TURNS_MAX);
  }

  function normalizeView(view) {
    for (var i = 0; i < VIEWS.length; i++) {
      if (VIEWS[i].id === view) return view;
    }
    return 'overview';
  }

  function stat(label, value, sub, modifier) {
    return '<article class="stat' + (modifier ? ' ' + modifier : '') + '">'
      + '<span class="stat-label">' + esc(label) + '</span>'
      + '<strong class="stat-value">' + value + '</strong>'
      + (sub ? '<span class="stat-sub">' + sub + '</span>' : '')
      + '</article>';
  }

  function statusOf(state) {
    if (state.over) {
      return state.flags.survived
        ? { key: 'survived', label: '终局' }
        : { key: 'bankrupt', label: '已破产' };
    }
    if (state.flags.interestShort) return { key: 'paused', label: '付息待决' };
    return { key: 'running', label: '进行中' };
  }

  // Compact terminal header used by the overview and the simple route shells.
  function renderTopbar(state, active, interactive) {
    var header = G.overviewSource.getHeader(state);
    var round = header.round;
    var status = header.status;
    var engineV2 = header.engineV2 === true;
    var engineMulti = header.engineMulti === true;
    var nav = '';
    if (interactive !== false) {
      var items = '';
      var navViews = engineV2 ? [{ id: 'overview', label: '总览' }] : VIEWS;
      if (!engineV2 && !engineMulti) {
        navViews = VIEWS.filter(function (item) { return item.id !== 'valuation'; });
      }
      for (var i = 0; i < navViews.length; i++) {
        var on = navViews[i].id === active;
        items += '<button type="button" class="view-tab' + (on ? ' is-active' : '')
          + '" data-tab="' + navViews[i].id + '"'
          + (on ? ' aria-current="page"' : '') + '>'
          + esc(navViews[i].label) + '</button>';
      }
      nav = '<nav class="terminal-nav" aria-label="主导航">' + items + '</nav>';
    }
    return '<header class="terminal-topbar">'
      + '<h1 class="sr-only">日本泡沫经济模拟器</h1>'
      + '<div class="brand" aria-label="泡沫纪元 · 日本泡沫经济模拟器">'
      + '<span class="brand-mark" aria-hidden="true">'
      + '<svg viewBox="0 0 24 24" width="24" height="24" fill="none">'
      + '<path d="M4 17.5V12m5 5.5V8m5 9.5V4.5m5 13V10" stroke="currentColor" stroke-width="2.4" stroke-linecap="square"/>'
      + '<path d="M3 20h18" stroke="currentColor" stroke-width="1.2" opacity=".45"/>'
      + '</svg></span>'
      + '<span class="brand-copy"><strong>泡沫纪元</strong><small>BUBBLE DESK</small></span>'
      + '</div>'
      + nav
      + '<div class="terminal-round">'
      + (engineMulti
        ? '<button type="button" class="terminal-save-btn" data-ui-action="open-save-dialog"'
          + ' aria-haspopup="dialog" aria-label="打开存档与读档">存档</button>'
        : '')
      + '<span class="round-index">第 <strong>' + round + '</strong><i>/ ' + header.turns + '</i></span>'
      + '<span class="round-sep" aria-hidden="true"></span>'
      + '<span class="round-month">' + esc(header.monthLabel) + '</span>'
      + '<span class="round-act">' + esc(header.actName) + '</span>'
      + '<span class="terminal-status is-' + status.key + '"><i aria-hidden="true"></i>' + esc(status.label) + '</span>'
      + (engineV2
        ? '<span class="engine-v2-badge" data-engine-v2-badge title="新引擎 Phase 1 · 48 个月合成固定参考路径，不是真实历史行情">'
          + esc(header.datasetLabel || '固定参考路径（模拟）· 新引擎') + '</span>'
        : '')
      + '</div>'
      + '</header>';
  }

  function renderNotice(notice) {
    if (!notice) return '';
    return '<p class="notice" role="alert">' + esc(notice) + '</p>';
  }

  function renderSummary(state) {
    var m = state.metrics;
    var cards = [];

    cards.push(stat(
      '净资产（万元）',
      num(m.equity),
      '',
      m.equity <= 0 ? 'is-negative' : ''
    ));
    cards.push(stat(
      '现金（万元）',
      num(state.cash),
      state.flags.interestShort ? '付息待决：现金为负' : '',
      state.cash < 0 ? 'is-negative' : ''
    ));
    cards.push(stat(
      '总债务（万元）',
      num(state.debt.total),
      '短债 ' + pct(state.debt.shortRatioBp) + ' · 月利率 ' + pct(state.debt.avgRateBp)
    ));
    cards.push(stat(
      '土地账面（万元）',
      num(state.land.book),
      '银行鉴定 ' + pct(state.land.apprFactorBp)
    ));
    cards.push(stat('股票市值（万元）', num(m.stockValue)));
    cards.push(stat('抵押值（万元）', num(m.collateralValue)));
    cards.push(stat(
      'LTV',
      pct(m.ltvBp),
      '上限 ' + pct(m.ltvLimitBp)
    ));
    cards.push(stat(
      '可新增借款（万元）',
      num(m.availableBorrow),
      '按本回合抵押率'
    ));
    cards.push(stat(
      '本月经营收入（万元）',
      num(m.monthlyIncome),
      '租金 ' + num(m.rent) + ' + 股息 ' + num(m.dividend)
    ));
    cards.push(stat('本月利息（万元）', num(m.interestDue)));
    cards.push(stat('市场热度', num(state.market.heat), '上限 ' + num(B.heatCap)));
    cards.push(stat('指数', num(state.market.indexLevel)));
    cards.push(stat(
      '收购压力',
      num(state.flags.acquisitionGauge),
      '上限 ' + num(B.gaugeCap)
    ));

    return '<section class="stat-grid" aria-label="核心数字">' + cards.join('') + '</section>';
  }

  function renderHoldingsTable(state) {
    var rows = '';
    for (var s = 0; s < state.stocks.length; s++) {
      var stock = state.stocks[s];
      var def = G.assets.get(stock.id) || {};
      var bound = state.loans && state.loans.contracts.some(function (c) {
        return c.collateralId === stock.id;
      });
      rows += '<tr>'
        + '<td>' + esc(stock.id) + '</td>'
        + '<td>' + esc((def.ticker ? def.ticker + ' · ' : '') + (def.name || '')) + '</td>'
        + '<td class="numeric">' + num(stock.shares) + '</td>'
        + '<td class="numeric">' + num(stock.price) + '</td>'
        + '<td class="numeric">' + num(stock.avgCost) + '</td>'
        + '<td>' + (bound ? '质押锁定' : '') + '</td>'
        + '</tr>';
    }

    return '<table class="holdings-table">'
      + '<thead><tr><th>编码</th><th>名称</th><th class="numeric">股数</th><th class="numeric">现价</th><th class="numeric">成本</th><th>状态</th></tr></thead>'
      + '<tbody>' + rows + '</tbody>'
      + '</table>';
  }

  function stockOptions() {
    var options = '';
    for (var i = 0; i < B.stocks.length; i++) {
      var def = B.stocks[i];
      options += '<option value="' + esc(def.id) + '">'
        + esc(def.id + ' · ' + def.name) + '</option>';
    }
    return options;
  }

  function renderStocks(state) {
    var m = state.metrics;
    return '<section class="panel stocks-panel" aria-label="股票">'
      + '<h2>股票</h2>'
      + '<p class="hint">查看本月报价与持仓，按当前价格买入或卖出。</p>'
      + '<div class="stat-grid">'
      + stat('股票市值（万元）', num(m.stockValue))
      + stat('股票抵押值（万元）', num(m.stockCollateral))
      + stat('指数', num(state.market.indexLevel))
      + stat('市场热度', num(state.market.heat), '上限 ' + num(B.heatCap))
      + '</div>'
      + '<h3>持仓</h3>'
      + renderHoldingsTable(state)
      + '<h3>交易</h3>'
      + '<div class="actions-grid"><div class="action-card">'
      + '<div class="field">'
      + '<label for="stock-ticker">股票</label>'
      + '<div class="field-control">'
      + '<select id="stock-ticker">' + stockOptions() + '</select>'
      + '</div>'
      + '</div>'
      + '<div class="field">'
      + '<label for="stock-qty">数量（股）</label>'
      + '<div class="field-control">'
      + '<input id="stock-qty" type="number" min="1" step="1" inputmode="numeric" autocomplete="off" placeholder="股数">'
      + '<button type="button" data-action="buyStock">买入</button>'
      + '<button type="button" data-action="sellStock">卖出</button>'
      + '</div>'
      + '<p class="hint">按当前价格成交；卖出扣税。</p>'
      + '</div>'
      + '</div></div>'
      + '</section>';
  }

  function renderLand(state) {
    var m = state.metrics;
    var parcels = G.land.list(state);

    var rows = '';
    var buyOptions = '';
    var sellOptions = '';
    for (var i = 0; i < parcels.length; i++) {
      var p = parcels[i];
      var status = p.owned ? (p.pending ? '公示中' : (p.bound ? '已抵押' : '持有')) : '可购买';
      rows += '<tr>'
        + '<td>' + esc(p.id) + '</td>'
        + '<td>' + esc(p.name) + '</td>'
        + '<td>' + esc(p.kind) + '</td>'
        + '<td class="numeric">' + num(p.book) + '</td>'
        + '<td class="numeric">' + num(p.marketValue) + '</td>'
        + '<td>' + esc(status) + '</td>'
        + '</tr>';
      if (!p.owned) {
        buyOptions += '<option value="' + esc(p.id) + '">'
          + esc(p.id + ' · ' + p.name + ' · ' + p.marketValue + ' 万元') + '</option>';
      }
      if (p.owned && !p.pending && !p.bound) {
        sellOptions += '<option value="' + esc(p.id) + '">'
          + esc(p.id + ' · ' + p.name) + '</option>';
      }
    }

    return '<section class="panel land-panel" aria-label="地产">'
      + '<h2>地产</h2>'
      + '<p class="hint">地块按编码整块持有与出售，成交时扣除税费与滑点。</p>'
      + '<div class="stat-grid">'
      + stat('土地账面（万元）', num(state.land.book), '银行鉴定 ' + pct(state.land.apprFactorBp))
      + stat('土地抵押值（万元）', num(m.landCollateral), '抵押率上限 ' + pct(m.ltvLimitBp))
      + stat('可新增借款（万元）', num(m.availableBorrow), '按本回合抵押率')
      + stat('本月租金（万元）', num(m.rent))
      + '</div>'
      + '<h3>地块台账</h3>'
      + '<table class="holdings-table">'
      + '<thead><tr><th>编码</th><th>名称</th><th>类型</th><th class="numeric">账面</th><th class="numeric">市价</th><th>状态</th></tr></thead>'
      + '<tbody>' + rows + '</tbody>'
      + '</table>'
      + '<div class="actions-grid"><div class="action-card">'
      + '<div class="field">'
      + '<label for="land-buy-id">购买地块</label>'
      + '<div class="field-control">'
      + '<select id="land-buy-id">' + buyOptions + '</select>'
      + '<button type="button" data-action="buyLand">买地</button>'
      + '</div>'
      + '<p class="hint">当前现金 ' + num(state.cash) + ' 万元；整块购买，按市价成交。</p>'
      + '</div>'
      + '<div class="field">'
      + '<label for="land-sell-id">出售地块</label>'
      + '<div class="field-control">'
      + '<select id="land-sell-id">' + sellOptions + '</select>'
      + '<button type="button" data-action="sellLand">卖地</button>'
      + '</div>'
      + '<p class="hint">整块出售，不可部分买卖。</p>'
      + '</div>'
      + '</div></div>'
      + '</section>';
  }

  function signedChange(valueBp) {
    return valueBp == null ? '—' : esc(O.formatSignedBpPercent(valueBp, 2));
  }

  function toneClass(tone) {
    if (tone === 'up') return 'is-up';
    if (tone === 'down') return 'is-down';
    return 'is-flat';
  }

  function renderTickerItem(item, duplicate) {
    var hidden = duplicate ? ' tabindex="-1" aria-hidden="true"' : '';
    var change = signedChange(item.changeBp);
    var label = item.title + ' ' + O.formatNumber(item.value) + ' ' + change;
    return '<button type="button" class="ticker-item' + (item.selected ? ' is-selected' : '')
      + '" data-ui-action="select-asset" data-asset-key="' + esc(item.key) + '"'
      + ' title="' + esc(label) + '" aria-label="' + esc(label) + '"' + hidden + '>'
      + '<span class="ticker-name">' + esc(item.code) + '</span>'
      + '<span class="ticker-value">' + esc(O.formatNumber(item.value)) + '</span>'
      + '<span class="ticker-change ' + toneClass(item.tone) + '">' + change + '</span>'
      + '</button>';
  }

  function renderTicker(items) {
    var primary = '';
    var duplicate = '';
    for (var i = 0; i < items.length; i++) {
      primary += renderTickerItem(items[i], false);
      duplicate += renderTickerItem(items[i], true);
    }
    return '<div class="ticker-bar" data-ticker aria-label="市场行情滚动条">'
      + '<div class="ticker-caption"><i aria-hidden="true"></i><span>市场快报</span></div>'
      + '<div class="ticker-viewport">'
      + '<div class="ticker-track">'
      + '<div class="ticker-group">' + primary + '</div>'
      + '<div class="ticker-group" aria-hidden="true">' + duplicate + '</div>'
      + '</div></div></div>';
  }

  function companyLogoUrl(code) {
    if (typeof code !== 'string') return null;
    return /^\d{4}$/.test(code) ? ('img/icons/companies/' + code + '.svg') : null;
  }

  function renderAssetRow(item, hideEmptyLogoSlot) {
    var logoUrl = item ? companyLogoUrl(item.key) : null;
    var logoHtml = logoUrl
      ? '<span class="asset-logo-slot has-logo" aria-hidden="true"><img class="asset-logo-img" src="' + esc(logoUrl) + '" alt="" loading="lazy"></span>'
      : (hideEmptyLogoSlot ? '' : '<span class="asset-logo-slot" aria-hidden="true"></span>');
    return '<button type="button" class="asset-row' + (item.selected ? ' is-selected' : '')
      + '" data-ui-action="select-asset" data-asset-key="' + esc(item.key) + '"'
      + ' title="' + esc(item.name + ' · ' + item.sector) + '"'
      + ' aria-pressed="' + (item.selected ? 'true' : 'false') + '">'
      + '<span class="asset-main">' + logoHtml
      + '<span class="asset-copy"><span class="asset-name">' + esc(item.name) + '</span>'
      + '<span class="asset-code">' + esc(item.code) + '</span></span></span>'
      + '<span class="asset-price">' + esc(O.formatNumber(item.price)) + '</span>'
      + '<span class="asset-change ' + toneClass(item.tone) + '">' + signedChange(item.changeBp) + '</span>'
      + '</button>';
  }

  function renderAssetAvatar(asset, sizeClass) {
    var tone = esc(asset.sectorTone || 'neutral');
    var logoUrl = asset && asset.kind === 'stock' ? companyLogoUrl(asset.key || asset.ticker || asset.code) : null;
    if (logoUrl) {
      var logoCls = 'asset-avatar is-stock has-logo tone-' + tone + (sizeClass ? ' ' + sizeClass : '');
      return '<span class="' + logoCls + '" aria-hidden="true">'
        + '<img class="asset-logo-img" src="' + esc(logoUrl) + '" alt="" loading="lazy">'
        + '</span>';
    }
    var cls = 'asset-avatar is-' + esc(asset.kind || asset.avatar || 'stock') + ' tone-' + tone
      + (sizeClass ? ' ' + sizeClass : '');
    if (asset.kind === 'stock' || asset.kind === 'commodity' || asset.kind === 'fx' || asset.kind === 'credit') {
      return '<span class="' + cls + '" aria-hidden="true"><span class="avatar-letter">'
        + esc(asset.ticker || asset.code) + '</span></span>';
    }
    if (asset.kind === 'stockIndex') {
      return '<span class="' + cls + '" aria-hidden="true"><svg viewBox="0 0 24 24" width="15" height="15" fill="none">'
        + '<path d="M4 17V11m5 6V5m5 12V8m5 9V3" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>'
        + '</svg></span>';
    }
    if (asset.kind === 'landIndex') {
      return '<span class="' + cls + '" aria-hidden="true"><svg viewBox="0 0 24 24" width="15" height="15" fill="none">'
        + '<path d="M4 20h16M6 20V9l4-3v14M10 20V4l5-1v17M15 20v-7l4 2v5" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>'
        + '</svg></span>';
    }
    return '<span class="' + cls + '" aria-hidden="true"><svg viewBox="0 0 24 24" width="15" height="15" fill="none">'
      + '<path d="M12 21s6-5.2 6-11a6 6 0 1 0-12 0c0 5.8 6 11 6 11Z" stroke="currentColor" stroke-width="1.9"/>'
      + '<circle cx="12" cy="10" r="2" fill="currentColor"/></svg></span>';
  }

  function legendItem(label, value, cls, title) {
    return '<span class="legend-item' + (cls ? ' ' + cls : '') + '"'
      + (title ? ' title="' + esc(title) + '"' : '') + '>'
      + '<span class="legend-label">' + esc(label) + '</span>'
      + '<span class="legend-value">' + esc(value) + '</span></span>';
  }

  function legendNumber(value) {
    return value == null ? '—' : O.formatNumber(Math.round(value * 100) / 100);
  }

  function legendRow(cls, content) {
    return '<div class="legend-row ' + cls + '">' + content + '</div>';
  }

  // Top price/OHLC legend. MA is deliberately a separate row; volume lives in
  // its own legend under the volume pane via R.overviewVolumeLegend.
  // main.js reuses these renderers on crosshair moves and latest-bar restore.
  R.overviewLegend = function (record, kind, periodId) {
    if (!record) {
      return legendRow('legend-ohlc', '<span class="legend-empty">移入图表查看行情明细</span>');
    }
    var time = O.formatTime(record.time, periodId);
    var tone = toneClass(record.tone);
    if (kind === 'intraday') {
      return legendRow('legend-ohlc', legendItem('时间', time)
        + legendItem('价', legendNumber(record.price))
        + legendItem('均价', record.avgPrice == null ? '—' : Number(record.avgPrice).toFixed(2), 'legend-avg')
        + legendItem('涨跌额', O.formatSignedNumber(record.change), tone)
        + legendItem('涨跌幅', O.formatSignedBpPercent(record.changeBp, 2), tone));
    }
    return legendRow('legend-ohlc', legendItem('时间', time)
        + legendItem('开', legendNumber(record.open))
        + legendItem('高', legendNumber(record.high))
        + legendItem('低', legendNumber(record.low))
        + legendItem('收', legendNumber(record.close))
        + legendItem('涨跌额', O.formatSignedNumber(record.change), tone)
        + legendItem('涨跌幅', O.formatSignedBpPercent(record.changeBp, 2), tone)
        + legendItem('振幅', O.formatBpPercent(record.amplitudeBp, 2)))
      + legendRow('legend-ma', legendItem('MA7', legendNumber(record.ma7), 'legend-ma7')
        + legendItem('MA25', legendNumber(record.ma25), 'legend-ma25')
        + legendItem('MA99', legendNumber(record.ma99), 'legend-ma99'));
  };

  R.overviewVolumeLegend = function (record) {
    if (!record) return legendRow('legend-volume', '<span class="legend-empty">成交量 —</span>');
    var volumeTone = toneClass(record.volumeTone || record.tone);
    return legendRow('legend-volume', legendItem('Vol', O.formatCompact(record.volume), volumeTone, O.formatNumber(record.volume))
      + legendItem('成交额', O.formatCompact(record.turnover), volumeTone, O.formatNumber(record.turnover)));
  };

  R.overviewAssetRows = function (selector, hideEmptyLogoSlot) {
    if (selector.empty) {
      return '<div class="asset-empty" role="status"><span class="asset-empty-mark" aria-hidden="true">'
        + '<svg viewBox="0 0 24 24" width="22" height="22" fill="none">'
        + '<circle cx="10.5" cy="10.5" r="6.5" stroke="currentColor" stroke-width="1.7"/>'
        + '<path d="m15.5 15.5 4.5 4.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>'
        + '</svg></span><strong>没有找到匹配资产</strong><span>' + esc(selector.emptyText) + '</span>'
        + '<small>试试代码、名称，或清空筛选</small></div>';
    }
    var html = '';
    for (var i = 0; i < selector.items.length; i++) html += renderAssetRow(selector.items[i], hideEmptyLogoSlot);
    return html;
  };

  function renderNewsItem(item) {
    var unread = !item.read;
    return '<button type="button" class="news-item' + (unread ? ' is-unread' : '') + '"'
      + ' data-ui-action="mark-news" data-news-id="' + esc(item.id) + '"'
      + (unread ? '' : ' disabled')
      + ' aria-label="' + esc((unread ? '未读消息：' : '已读消息：') + item.title) + '">'
      + '<span class="news-meta"><i aria-hidden="true"></i><span>' + esc(item.timeLabel) + '</span>'
      + '<span class="news-state">' + (unread ? '未读' : '已读') + '</span></span>'
      + '<strong class="news-title">' + esc(item.title) + '</strong>'
      + '<span class="news-summary">' + esc(item.text) + '</span>'
      + '</button>';
  }

  function renderTerminalOverview(state, notice, ui) {
    var model = O.buildModel(state, ui);
    var header = model.header;
    var account = model.account;
    var settlement = model.settlement;
    var chart = model.chart;
    var assetHeader = model.assetHeader;
    var asset = assetHeader.identity;
    var i;
    var j;

    var economyGroups = '';
    for (i = 0; i < model.economy.groups.length; i++) {
      var group = model.economy.groups[i];
      var groupMetrics = '';
      for (j = 0; j < group.metrics.length; j++) {
        var metric = group.metrics[j];
        groupMetrics += '<div class="econ-metric tone-' + esc(metric.tone) + '">'
          + '<div class="econ-metric-line"><span>' + esc(metric.label) + '</span>'
          + '<strong>' + esc(metric.valueText) + '</strong></div>'
          + (metric.barPct == null ? ''
            : '<span class="econ-track" aria-hidden="true"><i style="width:' + metric.barPct + '%"></i></span>')
          + '</div>';
      }
      economyGroups += '<div class="econ-group" data-econ-group="' + esc(group.id) + '">'
        + '<div class="econ-group-title"><span>' + esc(group.label) + '</span><i aria-hidden="true"></i></div>'
        + '<div class="econ-grid">' + groupMetrics + '</div></div>';
    }

    var selectorTabs = '';
    for (i = 0; i < model.selector.tabs.length; i++) {
      var selectorTab = model.selector.tabs[i];
      selectorTabs += '<button type="button" class="selector-tab' + (selectorTab.active ? ' is-active' : '')
        + '" data-ui-action="set-selector-tab" data-selector-tab="' + selectorTab.id + '"'
        + ' aria-pressed="' + (selectorTab.active ? 'true' : 'false') + '">'
        + esc(selectorTab.label) + '</button>';
    }
    var assetRows = R.overviewAssetRows(model.selector, header.engineMulti === true);
    var selectorColumns = '';
    for (i = 0; i < model.selector.columns.length; i++) {
      var column = model.selector.columns[i];
      selectorColumns += '<div class="asset-col is-' + column.key + '" role="columnheader"'
        + ' aria-sort="' + column.ariaSort + '">'
        + '<button type="button" class="asset-sort' + (column.active ? ' is-active' : '')
        + '" data-ui-action="set-sort" data-sort-key="' + column.key + '"'
        + ' aria-label="' + esc(column.ariaLabel) + '">'
        + '<span>' + esc(column.label) + '</span><i aria-hidden="true">' + column.arrow + '</i>'
        + '</button></div>';
    }

    var periodButtons = '';
    for (i = 0; i < chart.periods.length; i++) {
      var period = chart.periods[i];
      periodButtons += '<button type="button" class="period-btn' + (period.active ? ' is-active' : '')
        + '" data-ui-action="set-period" data-period="' + esc(period.id) + '"'
        + ' aria-pressed="' + (period.active ? 'true' : 'false') + '">'
        + esc(period.label) + '</button>';
    }

    var assetStats = '';
    for (i = 0; i < assetHeader.stats.length; i++) {
      var statItem = assetHeader.stats[i];
      assetStats += '<div class="asset-stat">'
        + '<span>' + esc(statItem.label) + '</span>'
        + '<strong class="tone-' + esc(statItem.tone) + '"'
        + (statItem.title ? ' title="' + esc(statItem.title) + '"' : '') + '>'
        + esc(statItem.valueText) + '</strong></div>';
    }

    var newsItems = '';
    if (model.news.empty) {
      newsItems = '<p class="news-empty">本月暂无公告。</p>';
    } else {
      for (i = 0; i < model.news.items.length; i++) newsItems += renderNewsItem(model.news.items[i]);
    }
    var footerLeft = model.news.canExpand
      ? '<button type="button" class="link-btn" data-ui-action="toggle-news">'
        + (model.news.expanded ? '收起' : '全部消息 (' + model.news.total + ')') + '</button>'
      : '<span class="news-total">共 ' + model.news.total + ' 条</span>';
    var markAllLabel = model.news.unreadCount > 0 ? '全部已读' : '已全部阅读';
    var newsFooter = '<div class="news-foot">' + footerLeft
      + '<button type="button" class="link-btn" data-ui-action="mark-all-news"'
      + (model.news.unreadCount > 0 ? '' : ' disabled') + '>' + markAllLabel + '</button></div>';

    var settleButton = settlement.canSettle
      ? '<button type="button" class="settle-btn" data-action="settleTurn">'
        + '<span>' + esc(settlement.buttonLabel) + '</span><i aria-hidden="true">→</i></button>'
      : '<button type="button" class="settle-btn" disabled>' + esc(header.status.label) + '</button>';
    var cashShortNote = settlement.cashShort
      ? '<p class="settle-alert" role="status"><i aria-hidden="true">!</i>按当前收支，结算时现金可能不足以付息。</p>'
      : '';

    var chartEmpty = chart.empty
      ? '<div class="chart-empty"><span class="chart-empty-mark" aria-hidden="true">'
        + '<svg viewBox="0 0 84 36" width="84" height="36" fill="none">'
        + '<path d="M2 29L18 22l13 4 15-14 14 7 20-15" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>'
        + '<circle cx="80" cy="4" r="3" fill="currentColor"/></svg></span>'
        + '<strong>' + esc(chart.emptyTitle) + '</strong><span>' + esc(chart.emptyText) + '</span></div>'
      : '';
    var legendHtml = R.overviewLegend(chart.latest, chart.kind, chart.period);
    var volumeLegendHtml = R.overviewVolumeLegend(chart.latest);
    var unreadPill = model.news.unreadCount > 0
      ? '<span class="news-unread">' + model.news.unreadCount + ' 条未读</span>'
      : '<span class="news-unread is-zero">已读</span>';
    var quoteChange = signedChange(assetHeader.monthChange.bp);
    var headSubtitle = (asset.sector ? asset.sector + ' · ' : '') + (asset.category || '');
    var codeLabel = asset.code + (asset.ticker && asset.ticker !== asset.code ? ' · ' + asset.ticker : '');

    var settlementFlow = '';
    if (settlement.flow && settlement.flow.length) {
      for (i = 0; i < settlement.flow.length; i++) {
        var flowItem = settlement.flow[i];
        var flowClass = flowItem.tone && flowItem.tone !== 'neutral' ? ' class="is-' + esc(flowItem.tone) + '"' : '';
        settlementFlow += '<div><dt>' + esc(flowItem.label) + '</dt><dd' + flowClass + '>'
          + esc(flowItem.sign || '') + esc(O.formatNumber(flowItem.value)) + '</dd></div>';
      }
      var totalClass = settlement.totalTone && settlement.totalTone !== 'neutral'
        ? ' class="is-' + esc(settlement.totalTone) + '"' : '';
      settlementFlow += '<div class="settle-total"><dt>' + esc(settlement.totalLabel || '合计') + '</dt><dd' + totalClass + '>'
        + esc(O.formatNumber(settlement.totalValue)) + '<small>' + esc(settlement.totalUnit || '万元') + '</small></dd></div>';
    } else {
      settlementFlow = '<div><dt>租金收入</dt><dd class="is-up">+' + esc(O.formatNumber(settlement.rent)) + '</dd></div>'
        + '<div><dt>股息收入</dt><dd class="is-up">+' + esc(O.formatNumber(settlement.dividend)) + '</dd></div>'
        + '<div><dt>应付利息</dt><dd' + (settlement.interestDue > 0 ? ' class="is-down">-' : '>')
        + esc(O.formatNumber(settlement.interestDue)) + '</dd></div>'
        + '<div><dt>到期短债</dt><dd>' + esc(O.formatNumber(settlement.shortDebtDue)) + '</dd></div>'
        + '<div class="settle-total"><dt>经营后现金</dt><dd class="' + (settlement.cashShort ? 'is-down' : '') + '">'
        + esc(O.formatNumber(settlement.operatingCash)) + '<small>万元</small></dd></div>';
    }
    var creditLine = account.engineV2 === true
      ? '<div class="settle-credit"><span>抵押折扣 <strong>' + pct(account.discountBp) + '</strong>'
        + '<em>LTV 上限 ' + pct(account.ltvBp) + '</em></span>'
        + '<span>可借额度 <strong>' + esc(O.formatNumber(account.availableBorrow)) + '</strong> 万</span></div>'
      : '<div class="settle-credit"><span>LTV <strong>' + pct(account.ltvBp) + '</strong>'
        + '<em>上限 ' + pct(account.ltvLimitBp) + '</em></span>'
        + '<span>可借额度 <strong>' + esc(O.formatNumber(account.availableBorrow)) + '</strong> 万</span></div>';
    var settlementHtml = '<section class="terminal-panel settlement-panel" aria-labelledby="overview-settlement-title">'
      + '<div class="panel-heading"><div><span class="panel-kicker">SETTLEMENT</span>'
      + '<h2 id="overview-settlement-title">本月结算</h2></div>'
      + '<span class="panel-tag">第 ' + header.round + ' 回合</span></div>'
      + '<div class="settle-hero"><div class="settle-hero-main"><span>净资产 <em>万元</em></span>'
      + '<strong class="' + (account.equity <= 0 ? 'is-down' : '') + '">' + esc(O.formatNumber(account.equity)) + '</strong></div>'
      + '<div class="settle-hero-side"><span>现金 <strong>' + esc(O.formatNumber(account.cash)) + '</strong></span>'
      + '<span>总债务 <strong>' + esc(O.formatNumber(account.debt)) + '</strong></span></div></div>'
      + '<dl class="settle-flow">' + settlementFlow + '</dl>'
      + creditLine
      + '<p class="settle-note">' + esc(settlement.note) + '</p>' + cashShortNote
      + settleButton + '</section>';

    var economyHtml = '<section class="terminal-panel economy-panel" aria-labelledby="overview-economy-title">'
      + '<div class="panel-heading"><div><span class="panel-kicker">MACRO PULSE</span>'
      + '<h2 id="overview-economy-title">经济环境</h2></div>'
      + '<span class="panel-tag">' + esc(header.actName.replace(/^Act\s*\d+\s*·\s*/, '')) + '</span></div>'
      + '<div class="economy-groups">' + economyGroups + '</div></section>';

    var chartHeaderHtml = '';
    if (chart.engineMulti) {
      var latestRec = chart.latest || null;
      var volRec = latestRec && latestRec.volume > 0
        ? latestRec
        : (chart.records && chart.records.length > 1 ? chart.records[chart.records.length - 2] : null);
      var ovChangeAmount = assetHeader.monthChange.amount == null ? '' : O.formatSignedNumber(assetHeader.monthChange.amount);
      var ovTone = toneClass(assetHeader.monthChange.tone);
      var ovTitle = asset.kind === 'stock' ? asset.code : asset.name;
      var ovSub = asset.kind === 'stock'
        ? (asset.name + (asset.sector ? ' · ' + asset.sector : ''))
        : (codeLabel + (asset.sector ? ' · ' + asset.sector : ''));
      var ovPricePrefix = asset.kind === 'stock' ? '¥' : '';
      chartHeaderHtml = '<header class="bn-stock-topbar is-overview">'
        + '<div class="bn-stock-identity">'
        + '<div class="bn-stock-avatar">' + renderAssetAvatar(asset, 'is-circle') + '</div>'
        + '<div class="bn-overview-title">'
        + '<h2 id="overview-chart-title">' + esc(ovTitle) + '</h2>'
        + '<span class="bn-stock-name-sub">' + esc(ovSub) + '</span>'
        + '</div></div>'
        + '<div class="bn-stock-price-block">'
        + '<div class="bn-price-line"><strong>' + ovPricePrefix + esc(O.formatNumber(assetHeader.value)) + '</strong>'
        + '<span class="bn-price-change ' + ovTone + '">'
        + (ovChangeAmount ? esc(ovChangeAmount) + ' ' : '') + quoteChange + '</span></div>'
        + '<div class="bn-price-meta">' + esc(assetHeader.unit) + ' · ' + esc(header.monthLabel) + '</div>'
        + '</div>'
        + '<div class="bn-stock-metrics" aria-label="关键行情指标">'
        + '<div><span>最高</span><strong>' + (latestRec ? ovPricePrefix + esc(O.formatNumber(latestRec.high)) : '—') + '</strong></div>'
        + '<div><span>最低</span><strong>' + (latestRec ? ovPricePrefix + esc(O.formatNumber(latestRec.low)) : '—') + '</strong></div>'
        + '<div><span>开盘</span><strong>' + (latestRec ? ovPricePrefix + esc(O.formatNumber(latestRec.open)) : '—') + '</strong></div>'
        + '<div><span>成交量</span><strong>' + (volRec && volRec.volume > 0 ? esc(O.formatCompact(volRec.volume)) : '—') + '</strong></div>'
        + '<div><span>成交额</span><strong>' + (volRec && volRec.turnover > 0 ? esc(O.formatCompact(volRec.turnover)) : '—') + '</strong></div>'
        + '</div>'
        + '</header>';
    } else {
      chartHeaderHtml = '<header class="asset-head">'
        + '<div class="asset-head-main">' + renderAssetAvatar(asset, 'is-large')
        + '<div class="asset-title-block"><div class="asset-code-line"><span>' + esc(codeLabel) + '</span>'
        + '<em>' + esc(asset.sector) + '</em></div>'
        + '<h2 id="overview-chart-title">' + esc(asset.name) + '</h2>'
        + '<p class="asset-subtitle">' + esc(headSubtitle) + '</p></div></div>'
        + '<div class="asset-head-quote"><div class="asset-price-line"><strong>' + esc(O.formatNumber(assetHeader.value)) + '</strong>'
        + '<span class="quote-unit">' + esc(assetHeader.unit) + '</span></div>'
        + '<div class="asset-head-change"><span class="quote-change ' + toneClass(assetHeader.monthChange.tone) + '">' + quoteChange + '</span>'
        + '<span class="quote-caption">' + esc(assetHeader.monthLabel) + '涨跌</span></div></div></header>'
        + '<div class="asset-stat-strip" aria-label="本月行情统计">' + assetStats + '</div>';
    }

    var chartHtml = '<section class="terminal-panel chart-panel" aria-labelledby="overview-chart-title">'
      + chartHeaderHtml
      + '<div class="chart-toolbar"><div class="period-tabs" role="group" aria-label="时间周期">' + periodButtons + '</div>'
      + (chart.engineMulti
        ? ''
        : '<span class="sim-badge" title="' + esc(chart.engineV2 ? chart.sourceNote : '固定预热月与月度锚点的展示投影，不参与成交、估值、追保或存档') + '"><i aria-hidden="true"></i>' + esc(chart.badgeLabel || '模拟行情') + '</span>')
      + '</div>'
      + '<div class="chart-legend" data-chart-legend aria-label="行情读数">' + legendHtml + '</div>'
      + '<div class="chart-stage' + (chart.empty ? ' is-empty' : '') + '">'
      + '<div id="overview-chart-slot" class="chart-slot"></div>'
      + '<div class="volume-pane-overlay" data-volume-overlay role="group" aria-label="成交量柱状图读数">'
      + '<div class="volume-pane-head"><div class="chart-volume-legend" data-chart-volume-legend aria-label="成交量读数">'
      + volumeLegendHtml + '</div><span class="volume-pane-title">成交量</span></div></div>'
      + '<div class="axis-tag axis-time-tag" data-axis-time hidden></div>'
      + '<div class="axis-tag axis-price-tag chart-price-tag is-flat" data-axis-price data-chart-price-label hidden></div>'
      + '<div class="axis-tag chart-volume-tag is-flat" data-chart-volume-label hidden></div>'
      + chartEmpty + '</div>'
      + '<footer class="chart-foot"><span><i aria-hidden="true"></i>' + esc(asset.name) + ' · ' + esc(chart.periodLabel)
      + (chart.engineMulti ? '' : (' · ' + (chart.engineV2 ? '引擎结算价月线' : '月线锚定')))
      + '</span>'
      + '<span>' + esc(chart.count + ' 根行情') + '</span></footer>'
      + (chart.engineV2 && !chart.engineMulti && chart.sourceNote ? '<p class="engine-source-note" data-engine-source-note>' + esc(chart.sourceNote) + '</p>' : '')
      + '</section>';

    var selectorHtml = '<section class="terminal-panel selector-panel" aria-labelledby="overview-selector-title">'
      + '<div class="selector-top"><div class="panel-heading"><div><span class="panel-kicker">MARKETS</span>'
      + '<h2 id="overview-selector-title">行情列表</h2></div></div></div>'
      + '<div class="asset-tools"><label class="asset-search' + (model.selector.hasQuery ? ' has-query' : '') + '">'
      + '<svg viewBox="0 0 20 20" width="14" height="14" fill="none" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.2" stroke="currentColor" stroke-width="1.5"/><path d="m12.5 12.5 3.7 3.7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>'
      + '<input type="search" data-asset-search value="' + esc(model.selector.query) + '" placeholder="搜索代码 / 名称" autocomplete="off" spellcheck="false" aria-label="筛选当前资产列表">'
      + '<button type="button" class="asset-search-clear" data-ui-action="clear-query" aria-label="清空搜索"'
      + (model.selector.hasQuery ? '' : ' hidden') + '>×</button></label></div>'
      + '<div class="selector-tabs" role="group" aria-label="资产类别">' + selectorTabs + '</div>'
      + '<div class="asset-list-head" role="row">' + selectorColumns + '</div>'
      + '<div class="asset-list" role="list" data-asset-list aria-label="可切换行情的资产">' + assetRows + '</div></section>';

    var newsHtml = '<section class="terminal-panel news-panel" aria-labelledby="overview-news-title">'
      + '<div class="news-head"><div class="panel-heading"><div><span class="panel-kicker">NEWSWIRE</span>'
      + '<h2 id="overview-news-title">最新消息</h2></div></div>' + unreadPill + '</div>'
      + '<div class="news-scroll' + (model.news.expanded ? ' is-expanded' : '') + '">' + newsItems + '</div>'
      + newsFooter + '</section>';

    return '<div class="terminal-shell">'
      + renderTopbar(state, 'overview', true)
      + renderNotice(notice)
      + '<div class="terminal-main">'
      + '<aside class="terminal-left" aria-label="结算与宏观经济">' + settlementHtml + economyHtml + '</aside>'
      + '<div class="terminal-center">' + chartHtml + '</div>'
      + '<aside class="terminal-right" aria-label="行情与消息">' + selectorHtml + newsHtml + '</aside>'
      + '</div>'
      + renderTicker(model.ticker)
      + '</div>';
  }

  function renderSimplePage(state, kind) {
    var account = O.buildAccount(state);
    var m = state.metrics;
    if (kind === 'assets') {
      return '<section class="route-card" aria-labelledby="asset-route-title">'
        + '<span class="panel-kicker">PORTFOLIO</span><h1 id="asset-route-title">我的资产</h1>'
        + '<p class="route-lead">集中盘点现金、股票与地产的账面价值，再前往对应市场调整持仓。</p>'
        + '<div class="route-metrics">'
        + '<div><span>净资产</span><strong>' + esc(O.formatNumber(account.equity)) + '</strong><small>万元</small></div>'
        + '<div><span>现金</span><strong>' + esc(O.formatNumber(account.cash)) + '</strong><small>万元</small></div>'
        + '<div><span>股票市值</span><strong>' + esc(O.formatNumber(m.stockValue)) + '</strong><small>万元</small></div>'
        + '<div><span>土地账面</span><strong>' + esc(O.formatNumber(state.land.book)) + '</strong><small>万元</small></div>'
        + '<div><span>总债务</span><strong>' + esc(O.formatNumber(account.debt)) + '</strong><small>万元</small></div>'
        + '</div><div class="route-actions">'
        + '<button type="button" class="primary" data-tab="stocks">查看股票</button>'
        + '<button type="button" data-tab="land">查看地产</button>'
        + '<button type="button" data-tab="overview">返回总览</button></div></section>';
    }
    return '<section class="route-card" aria-labelledby="loan-route-title">'
      + '<span class="panel-kicker">CREDIT DESK</span><h1 id="loan-route-title">贷款</h1>'
      + '<p class="route-lead">这里将承担借款、抵押物和还款的日常管理；当前先呈现本月债务概况。</p>'
      + '<div class="route-metrics">'
      + '<div><span>总债务</span><strong>' + esc(O.formatNumber(state.debt.total)) + '</strong><small>万元</small></div>'
      + '<div><span>平均利率</span><strong>' + pct(state.debt.avgRateBp) + '</strong><small>月</small></div>'
      + '<div><span>短债占比</span><strong>' + pct(state.debt.shortRatioBp) + '</strong><small></small></div>'
      + '<div><span>本月利息</span><strong>' + esc(O.formatNumber(m.interestDue)) + '</strong><small>万元</small></div>'
      + '<div><span>可借额度</span><strong>' + esc(O.formatNumber(account.availableBorrow)) + '</strong><small>万元</small></div>'
      + '</div><div class="route-actions">'
      + '<button type="button" class="primary" data-tab="overview">返回总览</button>'
      + '<button type="button" data-tab="assets">查看资产</button></div></section>';
  }

  function renderInterestDialog(state) {
    var pending = state.pendingSettlement || {};
    return '<div class="modal-backdrop">'
      + '<section class="modal" role="dialog" aria-modal="true" aria-labelledby="interest-dialog-title">'
      + '<h2 id="interest-dialog-title">付息不足</h2>'
      + '<p>现金不足以支付本月利息。请先选择处理方式；选择后会继续完成当月剩余结算。</p>'
      + '<dl class="env-grid">'
      + '<div><dt>本月应付利息</dt><dd>' + num(pending.interestDue || 0) + ' 万元</dd></div>'
      + '<div><dt>资金缺口</dt><dd>' + num(pending.shortfall || 0) + ' 万元</dd></div>'
      + '<div><dt>当前现金</dt><dd>' + num(state.cash) + ' 万元</dd></div>'
      + '<div><dt>已入账租金</dt><dd>' + num(pending.rent || 0) + ' 万元</dd></div>'
      + '<div><dt>已入账股息</dt><dd>' + num(pending.dividend || 0) + ' 万元</dd></div>'
      + '</dl>'
      + '<div class="modal-actions">'
      + '<button type="button" class="primary" data-action="borrowToPay">借新还息</button>'
      + '<button type="button" class="danger" data-action="defaultInterest">违约并立即追保</button>'
      + '</div>'
      + '</section>'
      + '</div>';
  }

  function renderGameOver(state) {
    var survived = state.flags.survived;
    var reason = survived
      ? '你活到了终局。'
      : (state.overReason || '公司已经破产。');
    return '<section class="panel verdict' + (survived ? ' verdict-survived' : '') + '" role="status">'
      + '<h2>游戏结束</h2>'
      + '<p>' + esc(reason) + '</p>'
      + '<div class="settle-row">'
      + '<button type="button" class="primary" data-action="restart">重新开始</button>'
      + '</div>'
      + '</section>';
  }

  function isEngineV2State(state) {
    return !!(G.overviewSource && typeof G.overviewSource.isV2State === 'function'
      && G.overviewSource.isV2State(state));
  }

  function isEngineMultiState(state) {
    return !!(G.overviewSource && typeof G.overviewSource.isMultiState === 'function'
      && G.overviewSource.isMultiState(state));
  }

  function multiWan(yen) {
    return O.formatNumber(Math.round((yen / 10000) * 100) / 100);
  }

  function poolLabel(poolId) {
    if (poolId === 'stock') return '股票抵押池';
    if (poolId === 'land') return '土地抵押池';
    return '无抵押授信';
  }

  function contractStatusLabel(status) {
    if (status === 'active') return '正常';
    if (status === 'delinquent') return '逾期';
    if (status === 'defaulted') return '违约';
    if (status === 'closed') return '已结清';
    return status;
  }

  function renderLoanContractCard(contract, selected) {
    var owedYen = contract.principalYen + contract.unpaidInterestYen;
    return '<button type="button" class="portfolio-contract' + (selected ? ' is-selected' : '') + '"'
      + ' data-ui-action="select-loan-contract" data-contract-id="' + esc(contract.contractId) + '"'
      + ' aria-pressed="' + (selected ? 'true' : 'false') + '">'
      + '<span class="portfolio-contract-head"><strong>' + esc(contract.contractId) + '</strong>'
      + '<span class="portfolio-status is-' + esc(contract.status) + '">' + esc(contractStatusLabel(contract.status)) + '</span></span>'
      + '<span class="portfolio-contract-line"><span>到期</span><strong>第 ' + (contract.maturityTurnIndex + 1) + ' 回合</strong></span>'
      + '<span class="portfolio-contract-line"><span>应还</span><strong>' + esc(multiWan(owedYen)) + ' 万</strong></span>'
      + '</button>';
  }

  function renderLoanContractViewer(contract) {
    if (!contract) {
      return '<section class="portfolio-pin" data-loan-viewer>'
        + '<span class="panel-kicker">LOAN CONTRACT</span><h3>合同查看</h3>'
        + '<p class="hint">当前暂无贷款合同。</p></section>';
    }
    var owedYen = contract.principalYen + contract.unpaidInterestYen;
    return '<section class="portfolio-pin" data-loan-viewer data-pin-id="' + esc(contract.contractId) + '">'
      + '<div class="portfolio-pin-head"><div><span class="panel-kicker">LOAN CONTRACT</span>'
      + '<h3>' + esc(contract.contractId) + '</h3></div>'
      + '<span class="panel-tag">' + esc(poolLabel(contract.poolId)) + '</span></div>'
      + '<dl class="portfolio-pin-data">'
      + '<div><dt>产品</dt><dd>' + esc(contract.productId + ' · ' + contract.productName) + '</dd></div>'
      + '<div><dt>状态</dt><dd>' + esc(contractStatusLabel(contract.status)) + '</dd></div>'
      + '<div><dt>本金（万元）</dt><dd>' + esc(multiWan(contract.principalYen)) + '</dd></div>'
      + '<div><dt>欠息（万元）</dt><dd>' + esc(multiWan(contract.unpaidInterestYen)) + '</dd></div>'
      + '<div><dt>年利率</dt><dd>' + pct(contract.annualRateBp) + '</dd></div>'
      + '<div><dt>期限</dt><dd>' + (contract.isShortTerm ? '短期' : '长期') + '</dd></div>'
      + '<div><dt>到期</dt><dd>第 ' + (contract.maturityTurnIndex + 1) + ' 回合</dd></div>'
      + '<div><dt>应还合计（万元）</dt><dd>' + esc(multiWan(owedYen)) + '</dd></div>'
      + '</dl></section>';
  }

  function sortedLoanContracts(view) {
    return view.contracts.slice().sort(function (a, b) {
      if (a.maturityTurnIndex !== b.maturityTurnIndex) return a.maturityTurnIndex - b.maturityTurnIndex;
      return a.contractId < b.contractId ? -1 : (a.contractId > b.contractId ? 1 : 0);
    });
  }

  function resolveLoanContract(contracts, wanted) {
    if (!contracts.length) return null;
    for (var i = 0; i < contracts.length; i++) {
      if (contracts[i].contractId === wanted) return contracts[i];
    }
    for (var j = 0; j < contracts.length; j++) {
      if (contracts[j].status !== 'closed' && contracts[j].principalYen + contracts[j].unpaidInterestYen > 0) {
        return contracts[j];
      }
    }
    return contracts[0];
  }

  function resolveHeldStockKey(view, wanted) {
    var first = null;
    for (var i = 0; i < view.positions.length; i++) {
      var pos = view.positions[i];
      if (pos.qty <= 0) continue;
      if (first === null) first = pos.assetId;
      if (pos.assetId === wanted) return pos.assetId;
    }
    return first;
  }

  function resolveOwnedLandKey(view, wanted) {
    var first = null;
    for (var i = 0; i < view.land.length; i++) {
      var parcel = view.land[i];
      if (!parcel.owned) continue;
      if (first === null) first = parcel.parcelId;
      if (parcel.parcelId === wanted) return parcel.parcelId;
    }
    return first;
  }

  function renderPinnedStock(pos) {
    if (!pos) {
      return '<section class="portfolio-pin" data-asset-pin="stock">'
        + '<span class="panel-kicker">PINNED STOCK</span><h3>股票详情</h3>'
        + '<p class="hint">当前无股票持仓。</p></section>';
    }
    var avgCostYen = pos.qty > 0 ? Math.round(pos.costYen / pos.qty) : 0;
    return '<section class="portfolio-pin" data-asset-pin="stock" data-pin-id="' + esc(pos.assetId) + '">'
      + '<div class="portfolio-pin-head"><div><span class="panel-kicker">PINNED STOCK</span>'
      + '<h3>' + esc(pos.name) + '</h3></div>'
      + '<span class="panel-tag">' + esc(pos.assetId) + '</span></div>'
      + '<dl class="portfolio-pin-data">'
      + '<div><dt>现价（日元）</dt><dd>' + num(pos.priceYen) + '</dd></div>'
      + '<div><dt>持有股数</dt><dd>' + num(pos.qty) + '</dd></div>'
      + '<div><dt>持仓市值（万元）</dt><dd>' + esc(multiWan(pos.marketValueYen)) + '</dd></div>'
      + '<div><dt>持仓成本（万元）</dt><dd>' + esc(multiWan(pos.costYen)) + '</dd></div>'
      + '<div><dt>持仓均价（日元）</dt><dd>' + num(avgCostYen) + '</dd></div>'
      + '<div><dt>浮动盈亏（万元）</dt><dd class="' + (pos.unrealizedPnlYen >= 0 ? 'is-up' : 'is-down') + '">'
      + esc(multiWan(pos.unrealizedPnlYen)) + '</dd></div>'
      + '</dl></section>';
  }

  function renderPinnedOwnEquity(company, view) {
    return '<section class="portfolio-pin" data-asset-pin="own">'
      + '<div class="portfolio-pin-head"><div><span class="panel-kicker">OWN COMPANY EQUITY</span>'
      + '<h3>我的公司股权</h3></div><span class="panel-tag">OWN</span></div>'
      + '<dl class="portfolio-pin-data">'
      + '<div><dt>当前股价（日元）</dt><dd>' + num(company.sharePriceYen) + '</dd></div>'
      + '<div><dt>持有股数</dt><dd>' + num(company.playerShares) + '</dd></div>'
      + '<div><dt>持股比例</dt><dd>' + pct(company.playerStakeBp) + '</dd></div>'
      + '<div><dt>外部持股</dt><dd>' + num(company.externalShares) + '</dd></div>'
      + '<div><dt>玩家持股市值（万元）</dt><dd>' + esc(multiWan(company.playerStakeValueYen)) + '</dd></div>'
      + '<div><dt>公司市值（万元）</dt><dd>' + esc(multiWan(company.marketCapYen)) + '</dd></div>'
      + '<div><dt>公司公示净资产（万元）</dt><dd>' + esc(multiWan(company.reportedNetWorthYen)) + '</dd></div>'
      + '<div><dt>股票池可借（含自有股权，万元）</dt><dd>' + esc(multiWan(view.pools.stock.availableYen)) + '</dd></div>'
      + '</dl>'
      + '<p class="hint">自有公司股权是玩家对公司的持股：可按股票池规则计入贷款抵押，但不重复计入公司净资产，也不进入股票指数。</p>'
      + '</section>';
  }

  function renderPinnedLand(parcel) {
    if (!parcel) {
      return '<section class="portfolio-pin" data-asset-pin="land">'
        + '<span class="panel-kicker">PINNED LAND</span><h3>地块详情</h3>'
        + '<p class="hint">当前未持有地块。</p></section>';
    }
    return '<section class="portfolio-pin" data-asset-pin="land" data-pin-id="' + esc(parcel.parcelId) + '">'
      + '<div class="portfolio-pin-head"><div><span class="panel-kicker">PINNED LAND</span>'
      + '<h3>' + esc(parcel.name) + '</h3></div>'
      + '<span class="panel-tag">' + esc(parcel.parcelId) + '</span></div>'
      + '<dl class="portfolio-pin-data">'
      + '<div><dt>当前市价（万元）</dt><dd>' + esc(multiWan(parcel.marketValueYen)) + '</dd></div>'
      + '<div><dt>购入成本（万元）</dt><dd>' + esc(multiWan(parcel.costYen)) + '</dd></div>'
      + '<div><dt>浮动盈亏（万元）</dt><dd class="' + (parcel.unrealizedPnlYen >= 0 ? 'is-up' : 'is-down') + '">'
      + esc(multiWan(parcel.unrealizedPnlYen)) + '</dd></div>'
      + '<div><dt>直接卖地净得（万元）</dt><dd>' + esc(multiWan(parcel.sellQuoteYen)) + '</dd></div>'
      + '<div><dt>类型</dt><dd>' + esc(parcel.kind) + '</dd></div>'
      + '<div><dt>区域</dt><dd>' + esc(parcel.district || '东京圈') + '</dd></div>'
      + '</dl></section>';
  }

  function renderMultiAssets(state, ui) {
    var view = window.EngineMulti.getView(state);
    var account = G.overviewSource.getAccount(state);
    var selectedStockId = resolveHeldStockKey(view, ui && ui.assetStockSelected);
    var selectedLandId = resolveOwnedLandKey(view, ui && ui.assetLandSelected);
    var hasOwn = !!(view.company && view.company.playerShares > 0);
    var viewerKind = ui && (ui.assetViewerKind === 'land' || ui.assetViewerKind === 'own')
      ? ui.assetViewerKind
      : 'stock';
    if (viewerKind === 'own' && !hasOwn) {
      viewerKind = selectedStockId !== null ? 'stock' : (selectedLandId !== null ? 'land' : 'stock');
    }
    if (viewerKind === 'land' && selectedLandId === null) {
      viewerKind = selectedStockId !== null ? 'stock' : (hasOwn ? 'own' : 'stock');
    }
    if (viewerKind === 'stock' && selectedStockId === null) {
      if (selectedLandId !== null) viewerKind = 'land';
      else if (hasOwn) viewerKind = 'own';
    }
    var stockActive = viewerKind === 'stock';
    var ownActive = viewerKind === 'own';
    var landActive = viewerKind === 'land';
    var selectedStock = null;
    var selectedLand = null;
    var heldStockCount = hasOwn ? 1 : 0;
    var stockRows = '';
    var stockRail = '';
    if (hasOwn) {
      stockRail += '<button type="button" class="portfolio-pick is-own' + (ownActive ? ' is-selected' : '') + '"'
        + ' data-ui-action="select-asset-own" aria-pressed="' + (ownActive ? 'true' : 'false') + '">'
        + '<span class="portfolio-pick-main"><strong>我的公司股权</strong>'
        + '<small>OWN · ' + num(view.company.playerShares) + ' 股 · ' + pct(view.company.playerStakeBp) + '</small></span>'
        + '<span class="portfolio-pick-price"><strong>¥' + num(view.company.sharePriceYen) + '</strong><small>现价</small></span>'
        + '</button>';
      stockRows += '<tr' + (ownActive ? ' class="is-pinned"' : '') + '>'
        + '<td>OWN</td>'
        + '<td>我的公司股权</td>'
        + '<td class="numeric">' + num(view.company.playerShares) + '</td>'
        + '<td class="numeric">' + num(view.company.sharePriceYen) + '</td>'
        + '<td class="numeric">' + esc(multiWan(view.company.playerStakeValueYen)) + '</td>'
        + '<td class="numeric">—</td>'
        + '</tr>';
    }
    for (var i = 0; i < view.positions.length; i++) {
      var pos = view.positions[i];
      if (pos.qty <= 0) continue;
      heldStockCount += 1;
      if (pos.assetId === selectedStockId) selectedStock = pos;
      stockRail += '<button type="button" class="portfolio-pick' + (stockActive && pos.assetId === selectedStockId ? ' is-selected' : '') + '"'
        + ' data-ui-action="select-asset-stock" data-asset-id="' + esc(pos.assetId) + '"'
        + ' aria-pressed="' + (stockActive && pos.assetId === selectedStockId ? 'true' : 'false') + '">'
        + '<span class="portfolio-pick-main"><strong>' + esc(pos.name) + '</strong>'
        + '<small>' + esc(pos.assetId) + ' · ' + num(pos.qty) + ' 股</small></span>'
        + '<span class="portfolio-pick-price"><strong>¥' + num(pos.priceYen) + '</strong><small>现价</small></span>'
        + '</button>';
      stockRows += '<tr' + (stockActive && pos.assetId === selectedStockId ? ' class="is-pinned"' : '') + '>'
        + '<td>' + esc(pos.assetId) + '</td>'
        + '<td>' + esc(pos.name) + '</td>'
        + '<td class="numeric">' + num(pos.qty) + '</td>'
        + '<td class="numeric">' + num(pos.priceYen) + '</td>'
        + '<td class="numeric">' + esc(multiWan(pos.marketValueYen)) + '</td>'
        + '<td class="numeric">' + esc(multiWan(pos.unrealizedPnlYen)) + '</td>'
        + '</tr>';
    }
    if (!stockRows) {
      stockRows = '<tr><td colspan="6">当前无股票持仓。</td></tr>';
    }

    var heldLandCount = 0;
    var landRows = '';
    var landRail = '';
    for (var j = 0; j < view.land.length; j++) {
      var parcel = view.land[j];
      if (!parcel.owned) continue;
      heldLandCount += 1;
      if (parcel.parcelId === selectedLandId) selectedLand = parcel;
      landRail += '<button type="button" class="portfolio-pick' + (landActive && parcel.parcelId === selectedLandId ? ' is-selected' : '') + '"'
        + ' data-ui-action="select-asset-land" data-parcel-id="' + esc(parcel.parcelId) + '"'
        + ' aria-pressed="' + (landActive && parcel.parcelId === selectedLandId ? 'true' : 'false') + '">'
        + '<span class="portfolio-pick-main"><strong>' + esc(parcel.name) + '</strong>'
        + '<small>' + esc(parcel.parcelId) + ' · ' + esc(parcel.kind) + '</small></span>'
        + '<span class="portfolio-pick-price"><strong>' + esc(formatLandWan(parcel.marketValueYen)) + '</strong><small>市价</small></span>'
        + '</button>';
      landRows += '<tr' + (landActive && parcel.parcelId === selectedLandId ? ' class="is-pinned"' : '') + '>'
        + '<td>' + esc(parcel.parcelId) + '</td>'
        + '<td>' + esc(parcel.name) + '</td>'
        + '<td>' + esc(parcel.kind) + '</td>'
        + '<td class="numeric">' + esc(multiWan(parcel.costYen)) + '</td>'
        + '<td class="numeric">' + esc(multiWan(parcel.marketValueYen)) + '</td>'
        + '<td class="numeric">' + esc(multiWan(parcel.unrealizedPnlYen)) + '</td>'
        + '</tr>';
    }
    if (!landRows) {
      landRows = '<tr><td colspan="6">当前未持有地块。</td></tr>';
    }

    return '<section class="portfolio-section assets-panel" data-multi-route="assets" aria-labelledby="asset-route-title">'
      + '<header class="portfolio-section-head">'
      + '<span class="panel-kicker">PORTFOLIO · ENGINE MULTI</span>'
      + '<h2 id="asset-route-title">我的资产</h2>'
      + '<p class="hint">所有资产市值、抵押能力与净资产均按当前游戏市价实时派生；自有公司股权是玩家对公司的持股，可计入股票池抵押，但不重复计入公司净资产。点选左右持有列表可在中间查看器查看。</p>'
      + '</header>'
      + '<div class="portfolio-layout">'
      + '<aside class="terminal-panel portfolio-panel portfolio-side" aria-label="股票持有状态">'
      + '<div class="portfolio-side-head"><div><span class="panel-kicker">STOCK HOLDINGS</span><h3>股票持有</h3></div>'
      + '<span class="panel-tag">' + heldStockCount + ' 只</span></div>'
      + '<div class="portfolio-side-list">' + (stockRail || '<p class="portfolio-empty">当前无股票持仓。</p>') + '</div>'
      + '</aside>'
      + '<div class="terminal-panel portfolio-panel portfolio-center">'
      + '<div class="stat-grid">'
      + stat('净资产（万元）', esc(O.formatNumber(account.equity)), '', account.equity <= 0 ? 'is-negative' : '')
      + stat('现金（万元）', esc(O.formatNumber(account.cash)), '现金永不为负')
      + stat('上市股票市值（万元）', esc(O.formatNumber(account.stockValue)))
      + stat('自有股权市值（万元）', esc(multiWan(view.company.playerStakeValueYen)), '可计入股票池抵押')
      + stat('地产市值（万元）', esc(O.formatNumber(account.landValue)))
      + stat('总债务（万元）', esc(O.formatNumber(account.debt)), '未付利息 ' + esc(O.formatNumber(account.unpaidInterest)) + ' 万')
      + stat('三池可借合计（万元）', esc(O.formatNumber(account.availableBorrow)), '股票池含自有股权')
      + '</div>'
      + '<div class="portfolio-viewer-slot" aria-label="持仓查看器">'
      + (landActive ? renderPinnedLand(selectedLand)
        : (ownActive ? renderPinnedOwnEquity(view.company, view) : renderPinnedStock(selectedStock)))
      + '</div>'
      + '<h3>股票持仓</h3>'
      + '<table class="holdings-table">'
      + '<thead><tr><th>代码</th><th>名称</th><th class="numeric">股数</th><th class="numeric">现价(日元)</th><th class="numeric">市值(万)</th><th class="numeric">浮盈(万)</th></tr></thead>'
      + '<tbody>' + stockRows + '</tbody></table>'
      + '<h3>持有地块</h3>'
      + '<table class="holdings-table">'
      + '<thead><tr><th>编号</th><th>名称</th><th>类型</th><th class="numeric">成本(万)</th><th class="numeric">市价(万)</th><th class="numeric">浮盈(万)</th></tr></thead>'
      + '<tbody>' + landRows + '</tbody></table>'
      + '</div>'
      + '<aside class="terminal-panel portfolio-panel portfolio-side" aria-label="地产持有状态">'
      + '<div class="portfolio-side-head"><div><span class="panel-kicker">LAND HOLDINGS</span><h3>地产持有</h3></div>'
      + '<span class="panel-tag">' + heldLandCount + ' 块</span></div>'
      + '<div class="portfolio-side-list">' + (landRail || '<p class="portfolio-empty">当前未持有地块。</p>') + '</div>'
      + '</aside>'
      + '</div>'
      + '<div class="route-actions">'
      + '<button type="button" class="primary" data-tab="stocks">前往股票交易</button>'
      + '<button type="button" data-tab="land">前往地产交易</button>'
      + '<button type="button" data-tab="loans">前往贷款台账</button>'
      + '<button type="button" data-tab="valuation">前往地产公示</button>'
      + '<button type="button" data-tab="overview">返回总览</button>'
      + '</div></section>';
  }

  function renderLandRevaluationButton(parcel) {
    if (!parcel) return '<button type="button" class="table-action-btn" disabled>重估</button>';
    var pending = parcel.pendingRevaluationValueYen > 0;
    return pending
      ? '<button type="button" class="table-action-btn" disabled>公示中</button>'
      : '<button type="button" class="table-action-btn" data-ui-action="revalue-land-direct"'
        + ' data-parcel-id="' + esc(parcel.parcelId) + '">重估</button>';
  }

  function renderValuationLandViewer(parcel) {
    if (!parcel) {
      return '<section class="portfolio-pin" data-valuation-viewer>'
        + '<span class="panel-kicker">LAND DISCLOSURE</span><h3>地块查看</h3>'
        + '<p class="hint">当前未持有地块。</p></section>';
    }
    var pending = parcel.pendingRevaluationValueYen > 0;
    var diffYen = parcel.marketValueYen - parcel.reportedValueYen;
    return '<section class="portfolio-pin" data-valuation-viewer data-pin-id="' + esc(parcel.parcelId) + '">'
      + '<div class="portfolio-pin-head"><div><span class="panel-kicker">LAND DISCLOSURE</span>'
      + '<h3>' + esc(parcel.name) + '</h3></div>'
      + '<span class="panel-tag">' + esc(parcel.parcelId) + '</span></div>'
      + '<dl class="portfolio-pin-data">'
      + '<div><dt>真实市价（万元）</dt><dd>' + esc(multiWan(parcel.marketValueYen)) + '</dd></div>'
      + '<div><dt>公司公示价值（万元）</dt><dd>' + esc(multiWan(parcel.reportedValueYen)) + '</dd></div>'
      + '<div><dt>差额（万元）</dt><dd class="' + (diffYen >= 0 ? 'is-up' : 'is-down') + '">'
      + esc(multiWan(diffYen)) + '</dd></div>'
      + '<div><dt>公示状态</dt><dd>' + (pending ? '公示中' : '已公示') + '</dd></div>'
      + '<div><dt>待公示价值（万元）</dt><dd>'
      + (pending ? esc(multiWan(parcel.pendingRevaluationValueYen)) : '—') + '</dd></div>'
      + '<div><dt>生效回合</dt><dd>'
      + (pending ? '第 ' + num(parcel.pendingRevaluationEffectiveTurnIndex + 1) + ' 回合' : '—') + '</dd></div>'
      + '<div><dt>购入成本（万元）</dt><dd>' + esc(multiWan(parcel.costYen)) + '</dd></div>'
      + '<div><dt>区域</dt><dd>' + esc(parcel.district || '东京圈') + '</dd></div>'
      + '</dl>'
      + '</section>';
  }

  function renderMultiValuation(state, ui) {
    var view = window.EngineMulti.getView(state);
    var selectedParcelId = resolveOwnedLandKey(view, ui && ui.valuationLandSelected);
    var ownedLand = [];
    var totalMarketYen = 0;
    var totalReportedYen = 0;
    var pendingCount = 0;
    var selectedParcel = null;
    var sideRail = '';
    var landOptions = '';
    var rows = '';
    for (var i = 0; i < view.land.length; i++) {
      var parcel = view.land[i];
      if (!parcel.owned) continue;
      ownedLand.push(parcel);
      totalMarketYen += parcel.marketValueYen;
      totalReportedYen += parcel.reportedValueYen;
      var pending = parcel.pendingRevaluationValueYen > 0;
      if (pending) pendingCount += 1;
      if (parcel.parcelId === selectedParcelId) selectedParcel = parcel;
      sideRail += '<button type="button" class="portfolio-pick' + (parcel.parcelId === selectedParcelId ? ' is-selected' : '') + '"'
        + ' data-ui-action="select-valuation-land" data-parcel-id="' + esc(parcel.parcelId) + '"'
        + ' aria-pressed="' + (parcel.parcelId === selectedParcelId ? 'true' : 'false') + '">'
        + '<span class="portfolio-pick-main"><strong>' + esc(parcel.name) + '</strong>'
        + '<small>' + esc(parcel.parcelId) + ' · ' + esc(parcel.kind) + (pending ? ' · 公示中' : '') + '</small></span>'
        + '<span class="portfolio-pick-price"><strong>' + esc(formatLandWan(parcel.marketValueYen)) + '</strong><small>真实市价</small></span>'
        + '</button>';
      landOptions += '<option value="' + esc(parcel.parcelId) + '"'
        + (parcel.parcelId === selectedParcelId ? ' selected' : '') + '>'
        + esc(parcel.parcelId + ' · ' + parcel.name + '（' + formatLandWan(parcel.marketValueYen)
          + (pending ? ' · 公示中' : '') + '）') + '</option>';
      if (parcel.parcelId !== selectedParcelId) continue;
      var diffYen = parcel.marketValueYen - parcel.reportedValueYen;
      var status = pending
        ? '公示中 · 第 ' + num(parcel.pendingRevaluationEffectiveTurnIndex + 1) + ' 回合生效'
        : '已公示';
      rows = '<tr class="is-pinned">'
        + '<td>' + esc(parcel.parcelId) + '</td>'
        + '<td>' + esc(parcel.name) + '</td>'
        + '<td class="numeric">' + esc(formatLandWan(parcel.marketValueYen)) + '</td>'
        + '<td class="numeric">' + esc(formatLandWan(parcel.reportedValueYen)) + '</td>'
        + '<td class="numeric ' + (diffYen >= 0 ? 'is-up' : 'is-down') + '">'
        + esc(formatLandWan(diffYen)) + '</td>'
        + '<td>' + esc(status) + '</td>'
        + '</tr>';
    }
    if (!rows) {
      rows = '<tr><td colspan="6">当前未持有可重估地块。</td></tr>';
    }
    if (!sideRail) {
      sideRail = '<p class="portfolio-empty">当前未持有地块。</p>';
    }
    if (!landOptions) {
      landOptions = '<option value="">当前未持有地块</option>';
    }

    return '<section class="portfolio-section valuation-panel" data-multi-route="valuation" aria-labelledby="valuation-route-title">'
      + '<header class="portfolio-section-head">'
      + '<span class="panel-kicker">LAND DISCLOSURE · ENGINE MULTI</span>'
      + '<h2 id="valuation-route-title">地产公示</h2>'
      + '<p class="hint">本页只管理持有地块的公示：真实市价用于买卖、抵押和追保；重估在 T 回合锁定地价，T+1 为公示期，T+2 计入公示价值。</p>'
      + '</header>'
      + '<div class="portfolio-layout valuation-layout">'
      + '<div class="terminal-panel portfolio-panel portfolio-center">'
      + '<div class="stat-grid">'
      + stat('已持有地块', num(ownedLand.length), '可重估 ' + (ownedLand.length - pendingCount) + ' 块')
      + stat('地产真实市价合计（万元）', esc(multiWan(totalMarketYen)), '当期参考地价')
      + stat('地产公示价值合计（万元）', esc(multiWan(totalReportedYen)), '当前公示口径')
      + stat('待公示地块', num(pendingCount), 'T+1 公示期')
      + '</div>'
      + '<h3>重估</h3>'
      + '<div class="actions-grid"><div class="action-card">'
      + '<div class="field"><label for="valuation-revalue-parcel">选择地块</label>'
      + '<div class="field-control">'
      + '<select id="valuation-revalue-parcel">' + landOptions + '</select>'
      + renderLandRevaluationButton(selectedParcel)
      + '</div><p class="hint">重估在 T 回合锁定当前地价，T+1 进入公示期，T+2 生效。</p></div>'
      + '</div></div>'
      + '<h3>公示</h3>'
      + '<div class="actions-grid"><div class="action-card">'
      + '<div class="field"><label for="valuation-disclose-parcel">选择地块</label>'
      + '<div class="field-control">'
      + '<select id="valuation-disclose-parcel">' + landOptions + '</select>'
      + (selectedParcel
        ? '<button type="button" class="table-action-btn" data-ui-action="select-valuation-land"'
          + ' data-parcel-id="' + esc(selectedParcel.parcelId) + '">查看公示</button>'
        : '<button type="button" class="table-action-btn" disabled>查看公示</button>')
      + '</div><p class="hint">公示期自动推进；下方查看器和持有地块展示只显示当前选择的地块。</p></div>'
      + '</div></div>'
      + '<div class="portfolio-viewer-slot" aria-label="地块查看器">'
      + renderValuationLandViewer(selectedParcel)
      + '</div>'
      + '<h3>选中地块公示</h3>'
      + '<table class="holdings-table">'
      + '<thead><tr><th>编号</th><th>名称</th><th class="numeric">真实市价(万)</th><th class="numeric">公示价值(万)</th>'
      + '<th class="numeric">差额(万)</th><th>公示状态</th></tr></thead>'
      + '<tbody>' + rows + '</tbody></table>'
      + '<p class="order-footnote">重估不改变真实市价和银行抵押：公示价值只用于账面公示。'
      + '公示期间若卖出地块，待公示取消。</p>'
      + '</div>'
      + '<aside class="terminal-panel portfolio-panel portfolio-side" aria-label="地产持有状态" data-valuation-land-rail>'
      + '<div class="portfolio-side-head"><div><span class="panel-kicker">LAND HOLDINGS</span><h3>地产持有</h3></div>'
      + '<span class="panel-tag">' + ownedLand.length + ' 块</span></div>'
      + '<div class="portfolio-side-list">' + sideRail + '</div>'
      + '</aside>'
      + '</div>'
      + '<div class="route-actions">'
      + '<button type="button" data-tab="land">查看地产详情</button>'
      + '<button type="button" data-tab="loans">前往贷款台账</button>'
      + '<button type="button" data-tab="overview">返回总览</button>'
      + '</div></section>';
  }

  function resolveMultiStockKey(view, ui) {
    var listed = [];
    for (var i = 0; i < view.markets.length; i++) {
      if (view.markets[i].listed !== false) listed.push(view.markets[i]);
    }
    if (!listed.length) return null;
    var wanted = ui && ui.stockSelected ? ui.stockSelected : (ui && ui.selectedAsset ? ui.selectedAsset : '');
    for (var j = 0; j < listed.length; j++) {
      if (listed[j].assetId === wanted) return wanted;
    }
    // Prefer 8058 (Mitsubishi Corp) as familiar opening stock when available
    for (var k = 0; k < listed.length; k++) {
      if (listed[k].assetId === '8058') return '8058';
    }
    return listed[0].assetId;
  }

  function renderMultiStockCompanyTab(selectedMkt) {
    var profile = G.companyProfiles && typeof G.companyProfiles.get === 'function'
      ? G.companyProfiles.get(selectedMkt.assetId)
      : null;
    if (!profile) {
      return '<section class="terminal-panel company-card">'
        + '<div class="panel-heading"><div><span class="panel-kicker">COMPANY OVERVIEW</span><h3>公司总览</h3></div></div>'
        + '<p class="company-summary">' + esc(selectedMkt.name) + '（' + esc(selectedMkt.ticker) + '）为本局已上市股票标的。</p>'
        + '</section>';
    }

    var segmentsHtml = '';
    for (var i = 0; i < profile.segments.length; i++) {
      segmentsHtml += '<li class="company-segment-item">' + esc(profile.segments[i]) + '</li>';
    }

    var shareholdersHtml = '';
    var maxPct = 0;
    for (var j = 0; j < profile.shareholders.length; j++) {
      if (profile.shareholders[j].pct > maxPct) maxPct = profile.shareholders[j].pct;
    }
    var scaleBase = Math.max(maxPct, 10);
    for (var k = 0; k < profile.shareholders.length; k++) {
      var sh = profile.shareholders[k];
      var barWidth = Math.max(8, Math.min(100, Math.round((sh.pct / scaleBase) * 100)));
      shareholdersHtml += '<div class="shareholder-row">'
        + '<div class="shareholder-meta">'
        + '<span class="shareholder-name">' + esc(sh.name) + '</span>'
        + '<span class="shareholder-role">' + esc(sh.role) + '</span>'
        + '<strong class="shareholder-pct">' + esc(sh.pct.toFixed(1)) + '%</strong>'
        + '</div>'
        + '<div class="shareholder-track" aria-hidden="true"><i style="width:' + barWidth + '%"></i></div>'
        + '</div>';
    }

    return '<section class="terminal-panel company-card" data-stock-subtab-panel="company">'
      + '<div class="panel-heading"><div><span class="panel-kicker">COMPANY OVERVIEW</span>'
      + '<h3>' + esc(profile.fullName) + '</h3></div>'
      + '<span class="panel-tag">' + esc(profile.enName) + '</span></div>'
      + '<div class="company-facts">'
      + '<div><span>东证代码</span><strong>' + esc(selectedMkt.ticker) + '</strong></div>'
      + '<div><span>所属行业</span><strong>' + esc(selectedMkt.sector || '上市企业') + '</strong></div>'
      + '<div><span>成立年份</span><strong>' + esc(profile.founded) + '</strong></div>'
      + '<div><span>总部所在地</span><strong>' + esc(profile.hq) + '</strong></div>'
      + '<div><span>财阀 / 金融系列</span><strong>' + esc(profile.keiretsu) + '</strong></div>'
      + '</div>'
      + '<div class="company-section">'
      + '<h4>公司介绍</h4>'
      + '<p class="company-summary">' + esc(profile.summary) + '</p>'
      + '</div>'
      + '<div class="company-section">'
      + '<h4>核心业务板块</h4>'
      + '<ul class="company-segments">' + segmentsHtml + '</ul>'
      + '</div>'
      + '</section>'
      + '<section class="terminal-panel company-card">'
      + '<div class="panel-heading"><div><span class="panel-kicker">SHAREHOLDERS</span>'
      + '<h3>股东总览（主要机构与交叉持股）</h3></div>'
      + '<span class="panel-tag">前五大股东</span></div>'
      + '<div class="shareholder-list">' + shareholdersHtml + '</div>'
      + '</section>';
  }

  function renderMultiOwnCompanyPanel(view) {
    var c = view.company;
    var locked = view.ended || c.tradedThisTurn;
    var buyDisabled = locked || c.sharePriceYen <= 0 || c.externalShares <= 0;
    var sellDisabled = locked || c.sharePriceYen <= 0 || c.playerShares <= 0;
    var statusText = view.ended
      ? '本局已结束'
      : (c.tradedThisTurn ? '本回合已交易，下一回合可继续' : '本回合可买卖一次');
    return '<section class="terminal-panel own-company-panel" data-multi-own-company>'
      + '<div class="panel-heading"><div><span class="panel-kicker">MY COMPANY</span>'
      + '<h3>我的公司股权</h3></div>'
      + '<span class="panel-tag">总股本固定</span></div>'
      + '<div class="stock-kpi-grid">'
      + '<div><span>总股本</span><strong>' + num(c.totalShares) + ' <small>股</small></strong></div>'
      + '<div><span>玩家 / 外部</span><strong>' + num(c.playerShares) + ' / ' + num(c.externalShares) + ' <small>股</small></strong></div>'
      + '<div><span>玩家持股比例</span><strong>' + pct(c.playerStakeBp) + '</strong></div>'
      + '<div><span>公司公示净资产</span><strong>' + esc(multiWan(c.reportedNetWorthYen)) + ' <small>万</small></strong></div>'
      + '<div><span>当前股价</span><strong>¥' + num(c.sharePriceYen) + ' <small>/股</small></strong></div>'
      + '<div><span>公司市值</span><strong>' + esc(multiWan(c.marketCapYen)) + ' <small>万</small></strong></div>'
      + '<div><span>玩家持股市值</span><strong>' + esc(multiWan(c.playerStakeValueYen)) + ' <small>万</small></strong></div>'
      + '<div><span>交易状态</span><strong>' + esc(statusText) + '</strong></div>'
      + '</div>'
      + '<div class="own-company-trade">'
      + '<div class="order-input-group"><label for="own-share-qty">买卖股数（股）</label>'
      + '<div class="order-input-box"><input id="own-share-qty" type="number" min="1" step="1" inputmode="numeric"'
      + ' autocomplete="off" placeholder="输入整股数"><span>股</span></div></div>'
      + '<div class="own-company-actions">'
      + '<button type="button" class="order-submit-btn is-buy" data-action="buyOwnShares"'
      + (buyDisabled ? ' disabled' : '') + '>买入公司股</button>'
      + '<button type="button" class="order-submit-btn is-sell" data-action="sellOwnShares"'
      + (sellDisabled ? ' disabled' : '') + '>卖出公司股</button>'
      + '</div></div>'
      + '<p class="order-footnote">总股本不变、无最低持股限制，股份只在玩家与外部市场之间转让；卖出所得进入现有资金池，买入从资金池支付。'
      + '每回合最多交易一次，沿用现有股票买卖佣金/税；股价按“公司公示净资产 / 总股本”实时计算，地产重估要等公示生效后才进入公示净资产。</p>'
      + '</section>';
  }

  function renderMultiStocks(state, ui) {
    var view = window.EngineMulti.getView(state);
    var account = G.overviewSource.getAccount(state);
    var stockPool = view.pools.stock;
    var selectedKey = resolveMultiStockKey(view, ui);
    var side = ui && ui.stockSide === 'sell' ? 'sell' : 'buy';
    var subtab = ui && ui.stockSubtab === 'company' ? 'company' : 'price';
    var pickerOpen = !!(ui && ui.stockPickerOpen);
    var pickerQuery = ui && typeof ui.stockPickerQuery === 'string' ? ui.stockPickerQuery : '';
    var queryLower = pickerQuery.trim().toLowerCase();
    var presetQty = ui && typeof ui.stockQty === 'number' && ui.stockQty > 0 ? ui.stockQty : '';
    var favMap = ui && ui.stockFavorites ? ui.stockFavorites : {};

    var selectedMkt = null;
    var selectedPos = null;
    var pickerItemsHtml = '';

    for (var i = 0; i < view.markets.length; i++) {
      var mkt = view.markets[i];
      var pos = view.positions[i];
      if (mkt.listed === false) continue;
      if (mkt.assetId === selectedKey) {
        selectedMkt = mkt;
        selectedPos = pos;
      }
      if (queryLower) {
        var hay = (mkt.assetId + ' ' + mkt.ticker + ' ' + mkt.name + ' ' + (mkt.sector || '')).toLowerCase();
        if (hay.indexOf(queryLower) < 0) continue;
      }
      var itemSummary = G.overviewSource.getAssetSummary(state, mkt.assetId);
      var itemChBp = itemSummary && itemSummary.month ? itemSummary.month.changeBp : 0;
      var itemTone = toneClass(O.bpTone(itemChBp));
      var isSel = mkt.assetId === selectedKey;
      var pickerLogo = companyLogoUrl(mkt.assetId);
      pickerItemsHtml += '<button type="button" class="stock-picker-item' + (isSel ? ' is-selected' : '') + '"'
        + ' data-ui-action="select-stock" data-asset-key="' + esc(mkt.assetId) + '">'
        + '<span class="picker-item-left-wrap">'
        + (pickerLogo ? '<span class="picker-item-logo"><img class="asset-logo-img" src="' + esc(pickerLogo) + '" alt="" loading="lazy"></span>' : '')
        + '<span class="picker-item-left">'
        + '<strong>' + esc(mkt.ticker) + (pos.qty > 0 ? '<i class="picker-pos-dot" title="已持仓"></i>' : '') + '</strong>'
        + '<small>' + esc(mkt.name) + (mkt.sector ? ' · ' + esc(mkt.sector) : '') + '</small>'
        + '</span></span>'
        + '<span class="picker-item-right">'
        + '<b>¥' + num(mkt.priceYen) + '</b>'
        + '<em class="' + itemTone + '">' + signedChange(itemChBp) + '</em>'
        + '</span>'
        + '</button>';
    }

    if (!selectedMkt || !selectedPos) {
      return '<section class="panel stocks-panel" data-multi-route="stocks"><h2>股票市场</h2><p class="hint">当前暂无已上市股票。</p></section>';
    }

    if (!pickerItemsHtml) {
      pickerItemsHtml = '<div class="stock-picker-empty">没有找到匹配的股票</div>';
    }

    var stockUi = Object.assign({}, ui || {}, { selectedAsset: selectedKey, selectorTab: 'stocks' });
    var stockModel = O.buildModel(state, stockUi);
    var chart = stockModel.chart;
    var assetHeader = stockModel.assetHeader;
    var asset = assetHeader.identity;
    var latestBar = chart.latest || null;
    var quoteChange = signedChange(assetHeader.monthChange.bp);
    var changeAmountText = assetHeader.monthChange.amount == null ? '' : O.formatSignedNumber(assetHeader.monthChange.amount);
    var changeTone = toneClass(assetHeader.monthChange.tone);
    var isFav = !!favMap[selectedKey];

    // Binance-style compact single-row stock header (height ~58px)
    var pickerPopoverHtml = pickerOpen
      ? '<div class="stock-picker-popover" data-stock-picker-popover role="listbox" aria-label="切换股票">'
        + '<div class="stock-picker-search-wrap">'
        + '<input type="search" data-stock-picker-search value="' + esc(pickerQuery) + '"'
        + ' placeholder="搜索代码 / 名称 / 行业" autocomplete="off" spellcheck="false">'
        + '</div>'
        + '<div class="stock-picker-list">' + pickerItemsHtml + '</div>'
        + '</div>'
      : '';

    var topBarHtml = '<header class="bn-stock-topbar">'
      + '<div class="bn-stock-identity">'
      + '<button type="button" class="bn-fav-btn' + (isFav ? ' is-fav' : '') + '"'
      + ' data-ui-action="toggle-stock-fav" data-asset-key="' + esc(selectedMkt.assetId) + '"'
      + ' aria-label="' + (isFav ? '取消自选' : '添加至自选') + '">'
      + '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">'
      + '<path d="M12 3.2l2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.5l-5.2 2.7 1-5.8-4.2-4.1 5.8-.8L12 3.2z"'
      + ' fill="' + (isFav ? 'currentColor' : 'none') + '" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>'
      + '</svg></button>'
      + '<div class="bn-stock-avatar">' + renderAssetAvatar(asset, 'is-circle') + '</div>'
      + '<div class="bn-stock-selector-wrap">'
      + '<button type="button" class="bn-stock-trigger' + (pickerOpen ? ' is-open' : '') + '"'
      + ' data-ui-action="toggle-stock-picker" aria-expanded="' + (pickerOpen ? 'true' : 'false') + '">'
      + '<span class="bn-stock-code-row"><h1>' + esc(selectedMkt.ticker) + '</h1>'
      + '<svg class="bn-caret" viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">'
      + '<path d="M16.8 8.4H7.2a.8.8 0 0 0-.6 1.3l4.8 5.6a.8.8 0 0 0 1.2 0l4.8-5.6a.8.8 0 0 0-.6-1.3z" fill="currentColor"/>'
      + '</svg></span>'
      + '<span class="bn-stock-name-sub">' + esc(selectedMkt.name) + '</span>'
      + '</button>'
      + pickerPopoverHtml
      + '</div></div>'
      + '<div class="bn-stock-price-block">'
      + '<div class="bn-price-line"><strong>¥' + num(selectedMkt.priceYen) + '</strong>'
      + '<span class="bn-price-change ' + changeTone + '">'
      + (changeAmountText ? esc(changeAmountText) + ' ' : '') + quoteChange + '</span></div>'
      + '<div class="bn-price-meta">东京证券交易所 · ' + esc(view.monthLabel) + '</div>'
      + '</div>'
      + '<div class="bn-stock-metrics" aria-label="关键行情指标">'
      + '<div><span>最高</span><strong>' + (latestBar ? '¥' + esc(O.formatNumber(latestBar.high)) : '—') + '</strong></div>'
      + '<div><span>最低</span><strong>' + (latestBar ? '¥' + esc(O.formatNumber(latestBar.low)) : '—') + '</strong></div>'
      + '<div><span>开盘</span><strong>' + (latestBar ? '¥' + esc(O.formatNumber(latestBar.open)) : '—') + '</strong></div>'
      + '<div><span>参考基准</span><strong>¥' + num(selectedMkt.referencePriceYen) + '</strong></div>'
      + '<div><span>相对溢价</span><strong class="' + toneClass(O.bpTone(selectedMkt.premiumToReferenceBp)) + '">' + signedChange(selectedMkt.premiumToReferenceBp) + '</strong></div>'
      + '<div><span>买/卖深度</span><strong>' + num(selectedMkt.bidLiquidityQty) + ' / ' + num(selectedMkt.askLiquidityQty) + '</strong></div>'
      + '</div>'
      + '</header>';

    var subtabsHtml = '<nav class="bn-subtabs" aria-label="个股视图切换">'
      + '<button type="button" class="bn-subtab' + (subtab === 'price' ? ' is-active' : '') + '"'
      + ' data-ui-action="set-stock-subtab" data-subtab="price">价格</button>'
      + '<button type="button" class="bn-subtab' + (subtab === 'company' ? ' is-active' : '') + '"'
      + ' data-ui-action="set-stock-subtab" data-subtab="company">公司</button>'
      + '</nav>';

    var maxBuyQty = selectedMkt.priceYen > 0 ? Math.floor(view.cashYen / selectedMkt.priceYen) : 0;
    var maxSellQty = selectedPos.qty;
    var selectedAvg = selectedPos.qty > 0 ? Math.round(selectedPos.costYen / selectedPos.qty) : 0;
    var estQty = typeof presetQty === 'number' ? presetQty : 0;
    var estAmountYen = estQty * selectedMkt.priceYen;
    var estTaxYen = side === 'sell' ? Math.ceil(estAmountYen * 0.01) : 0;

    var tradeCardHtml = '<aside class="stock-trade-rail" aria-label="个股交易面板">'
      + '<section class="terminal-panel stock-order-card">'
      + '<div class="order-side-tabs" role="tablist">'
      + '<button type="button" class="order-side-tab is-buy' + (side === 'buy' ? ' is-active' : '') + '"'
      + ' data-ui-action="set-stock-side" data-side="buy" aria-selected="' + (side === 'buy' ? 'true' : 'false') + '">买入</button>'
      + '<button type="button" class="order-side-tab is-sell' + (side === 'sell' ? ' is-active' : '') + '"'
      + ' data-ui-action="set-stock-side" data-side="sell" aria-selected="' + (side === 'sell' ? 'true' : 'false') + '">卖出</button>'
      + '</div>'
      + '<input type="hidden" id="stock-ticker" value="' + esc(selectedMkt.assetId) + '">'
      + '<div class="order-balance-row">'
      + '<span>' + (side === 'buy' ? '可用现金' : '可卖持仓') + '</span>'
      + '<strong>' + (side === 'buy' ? (esc(O.formatNumber(account.cash)) + ' 万元') : (num(maxSellQty) + ' 股')) + '</strong>'
      + '</div>'
      + '<div class="order-input-group">'
      + '<label>市价参考</label>'
      + '<div class="order-static-box"><span>¥' + num(selectedMkt.priceYen) + '</span><small>日元/股</small></div>'
      + '</div>'
      + '<div class="order-input-group">'
      + '<label for="stock-qty">委托数量（股）</label>'
      + '<div class="order-input-box">'
      + '<input id="stock-qty" type="number" min="1" step="1" inputmode="numeric" autocomplete="off" placeholder="输入整股数"'
      + (presetQty ? ' value="' + esc(presetQty) + '"' : '') + '>'
      + '<span>股</span></div>'
      + '</div>'
      + '<div class="order-pct-row" role="group" aria-label="快捷仓位比例">'
      + '<button type="button" class="order-pct-btn" data-ui-action="set-stock-pct" data-pct="25">25%</button>'
      + '<button type="button" class="order-pct-btn" data-ui-action="set-stock-pct" data-pct="50">50%</button>'
      + '<button type="button" class="order-pct-btn" data-ui-action="set-stock-pct" data-pct="75">75%</button>'
      + '<button type="button" class="order-pct-btn" data-ui-action="set-stock-pct" data-pct="100">100%</button>'
      + '</div>'
      + '<dl class="order-summary">'
      + '<div><dt>最大可' + (side === 'buy' ? '买' : '卖') + '</dt><dd>' + num(side === 'buy' ? maxBuyQty : maxSellQty) + ' 股</dd></div>'
      + '<div><dt>预估成交额</dt><dd data-stock-est-amount>' + (estQty > 0 ? esc(multiWan(estAmountYen)) + ' 万元' : '—') + '</dd></div>'
      + (side === 'sell' ? '<div><dt>卖出交易税 (1%)</dt><dd data-stock-est-tax>' + (estQty > 0 ? '¥' + num(estTaxYen) : '—') + '</dd></div>' : '')
      + '<div><dt>当前盘口深度</dt><dd>买 ' + num(selectedMkt.bidLiquidityQty) + ' / 卖 ' + num(selectedMkt.askLiquidityQty) + '</dd></div>'
      + '</dl>'
      + '<button type="button" class="order-submit-btn ' + (side === 'buy' ? 'is-buy' : 'is-sell') + '"'
      + ' data-action="' + (side === 'buy' ? 'buyStock' : 'sellStock') + '">'
      + (side === 'buy' ? '买入 ' : '卖出 ') + esc(selectedMkt.ticker + ' · ' + selectedMkt.name)
      + '</button>'
      + '</section>'
      + '<section class="terminal-panel stock-pool-card">'
      + '<div class="panel-heading"><div><span class="panel-kicker">STOCK COLLATERAL</span><h3>股票抵押池</h3></div></div>'
      + '<dl class="order-summary">'
      + '<div><dt>上市股票市值</dt><dd>' + esc(O.formatNumber(account.stockValue)) + ' 万</dd></div>'
      + '<div><dt>自有公司股权</dt><dd>' + esc(multiWan(view.company.playerStakeValueYen)) + ' 万</dd></div>'
      + '<div><dt>池授信额度（含自有）</dt><dd>' + esc(multiWan(stockPool.capacityYen)) + ' 万</dd></div>'
      + '<div><dt>池已借债务</dt><dd>' + esc(multiWan(stockPool.debtYen)) + ' 万</dd></div>'
      + '<div><dt>剩余可借</dt><dd class="is-up">' + esc(multiWan(stockPool.availableYen)) + ' 万</dd></div>'
      + '</dl>'
      + '<button type="button" class="link-btn stock-pool-link" data-tab="loans">前往贷款与合同台账 →</button>'
      + '</section>'
      + '</aside>';

    var leftMainHtml = '';
    if (subtab === 'company') {
      leftMainHtml = '<div class="stock-main-col">' + renderMultiStockCompanyTab(selectedMkt) + '</div>';
    } else {
      var periodButtons = '';
      for (var p = 0; p < chart.periods.length; p++) {
        var per = chart.periods[p];
        periodButtons += '<button type="button" class="period-btn' + (per.active ? ' is-active' : '')
          + '" data-ui-action="set-period" data-period="' + esc(per.id) + '"'
          + ' aria-pressed="' + (per.active ? 'true' : 'false') + '">'
          + esc(per.label) + '</button>';
      }
      var legendHtml = R.overviewLegend(chart.latest, chart.kind, chart.period);
      var volumeLegendHtml = R.overviewVolumeLegend(chart.latest);

      leftMainHtml = '<div class="stock-main-col">'
        + '<section class="terminal-panel stock-hero-panel" data-stock-subtab-panel="price">'
        + '<div class="chart-toolbar"><div class="period-tabs" role="group" aria-label="时间周期">' + periodButtons + '</div></div>'
        + '<div class="chart-legend" data-chart-legend aria-label="行情读数">' + legendHtml + '</div>'
        + '<div class="chart-stage">'
        + '<div id="overview-chart-slot" class="chart-slot"></div>'
        + '<div class="volume-pane-overlay" data-volume-overlay role="group" aria-label="成交量柱状图读数">'
        + '<div class="volume-pane-head"><div class="chart-volume-legend" data-chart-volume-legend aria-label="成交量读数">'
        + volumeLegendHtml + '</div><span class="volume-pane-title">成交量</span></div></div>'
        + '<div class="axis-tag axis-time-tag" data-axis-time hidden></div>'
        + '<div class="axis-tag axis-price-tag chart-price-tag is-flat" data-axis-price data-chart-price-label hidden></div>'
        + '<div class="axis-tag chart-volume-tag is-flat" data-chart-volume-label hidden></div>'
        + '</div>'
        + '<footer class="chart-foot"><span><i aria-hidden="true"></i>' + esc(selectedMkt.name) + ' · ' + esc(chart.periodLabel) + '</span>'
        + '<span>' + esc(chart.count + ' 根行情') + '</span></footer>'
        + '</section>'
        + '<section class="terminal-panel stock-position-card">'
        + '<div class="panel-heading"><div><span class="panel-kicker">MY POSITION</span><h3>我的持仓与风险</h3></div>'
        + '<span class="panel-tag">' + (selectedPos.qty > 0 ? '已持仓' : '空仓') + '</span></div>'
        + '<div class="stock-kpi-grid">'
        + '<div><span>当前持仓</span><strong>' + num(selectedPos.qty) + ' <small>股</small></strong></div>'
        + '<div><span>持仓均价</span><strong>' + (selectedPos.qty > 0 ? '¥' + num(selectedAvg) : '—') + '</strong></div>'
        + '<div><span>持仓市值</span><strong>' + esc(multiWan(selectedPos.marketValueYen)) + ' <small>万</small></strong></div>'
        + '<div><span>未实现盈亏</span><strong class="' + (selectedPos.unrealizedPnlYen > 0 ? 'is-up' : (selectedPos.unrealizedPnlYen < 0 ? 'is-down' : '')) + '">'
        + (selectedPos.qty > 0 ? esc(multiWan(selectedPos.unrealizedPnlYen)) + ' <small>万</small>' : '—') + '</strong></div>'
        + '<div><span>实际波动率</span><strong>' + pct(selectedMkt.volatilityBp) + '</strong></div>'
        + '<div><span>玩家持仓集中度</span><strong>' + pct(selectedMkt.concentrationBp) + '</strong></div>'
        + '</div></section>'
        + '</div>';
    }

    return '<div class="stock-desk" data-multi-route="stocks" aria-label="股票交易终端">'
      + topBarHtml
      + subtabsHtml
      + renderMultiOwnCompanyPanel(view)
      + '<div class="stock-desk-grid">' + leftMainHtml + tradeCardHtml + '</div>'
      + '</div>';
  }

  function formatLandWan(yen) {
    var wan = Math.round(yen / 10000);
    if (wan >= 10000) {
      return (Math.round((wan / 10000) * 100) / 100) + ' 亿';
    }
    return O.formatNumber(wan) + ' 万';
  }

  function resolveMultiLandKey(view, ui) {
    if (!view.land || !view.land.length) return null;
    var wanted = ui && ui.landSelected ? ui.landSelected : '';
    for (var i = 0; i < view.land.length; i++) {
      if (view.land[i].parcelId === wanted) return wanted;
    }
    return view.land[0].parcelId;
  }

  function renderMultiLand(state, ui) {
    var view = window.EngineMulti.getView(state);
    var account = G.overviewSource.getAccount(state);
    var landPool = view.pools.land;
    var selectedId = resolveMultiLandKey(view, ui);
    var activeDistrict = ui && ui.landDistrict ? ui.landDistrict : 'all';

    var districts = ['all', 'owned'];
    var districtSeen = { all: true, owned: true };
    var ownedCount = 0;
    var selectedParcel = null;

    for (var i = 0; i < view.land.length; i++) {
      var lp = view.land[i];
      if (lp.owned) ownedCount += 1;
      if (lp.parcelId === selectedId) selectedParcel = lp;
      var dist = lp.district || '东京圈';
      if (!districtSeen[dist]) {
        districtSeen[dist] = true;
        districts.push(dist);
      }
    }
    if (!selectedParcel && view.land.length) selectedParcel = view.land[0];

    var filterBtns = '';
    for (var d = 0; d < districts.length; d++) {
      var dk = districts[d];
      var dLabel = dk === 'all' ? ('全部 (' + view.land.length + ')')
        : (dk === 'owned' ? ('已持有 (' + ownedCount + ')') : dk);
      filterBtns += '<button type="button" class="land-filter-btn' + (activeDistrict === dk ? ' is-active' : '') + '"'
        + ' data-ui-action="set-land-district" data-district="' + esc(dk) + '">' + esc(dLabel) + '</button>';
    }

    var listHtml = '';
    for (var j = 0; j < view.land.length; j++) {
      var p = view.land[j];
      if (activeDistrict === 'owned' && !p.owned) continue;
      if (activeDistrict !== 'all' && activeDistrict !== 'owned' && (p.district || '东京圈') !== activeDistrict) continue;
      var isSel = selectedParcel && p.parcelId === selectedParcel.parcelId;
      listHtml += '<button type="button" class="land-list-item' + (isSel ? ' is-selected' : '') + (p.owned ? ' is-owned' : '') + '"'
        + ' data-ui-action="select-land" data-parcel-id="' + esc(p.parcelId) + '">'
        + '<span class="land-item-main">'
        + '<span class="land-item-title"><strong>' + esc(p.name) + '</strong>'
        + '<em class="land-status-dot' + (p.owned ? ' is-owned' : '') + '">' + (p.owned ? '已持有' : '可买') + '</em></span>'
        + '<small>' + esc(p.parcelId + ' · ' + (p.district ? p.district + ' · ' : '') + p.kind) + '</small>'
        + '</span>'
        + '<span class="land-item-price">' + esc(formatLandWan(p.marketValueYen)) + '</span>'
        + '</button>';
    }
    if (!listHtml) {
      listHtml = '<div class="land-list-empty">当前筛选下暂无地块</div>';
    }

    var detailCardHtml = '';
    if (selectedParcel) {
      var estRentYen = view.currentPolicy
        ? Math.floor((selectedParcel.marketValueYen * view.currentPolicy.rentYieldAnnualBp) / 120000)
        : 0;
      var canAfford = view.cashYen >= selectedParcel.marketValueYen;
      detailCardHtml = '<section class="terminal-panel land-detail-card">'
        + '<div class="panel-heading"><div><span class="panel-kicker">'
        + esc(selectedParcel.parcelId + ' · ' + (selectedParcel.district || '东京圈')) + '</span>'
        + '<h3>' + esc(selectedParcel.name) + '</h3></div>'
        + '<span class="land-badge' + (selectedParcel.owned ? ' is-owned' : '') + '">'
        + (selectedParcel.owned ? '已持有' : '可购买') + '</span></div>'
        + '<div class="land-price-hero">'
        + '<strong>' + esc(formatLandWan(selectedParcel.marketValueYen)) + '</strong>'
        + '<span>' + esc(selectedParcel.kind) + ' · 当前市价</span>'
        + '</div>'
        + '<dl class="order-summary">'
        + '<div><dt>直接卖地净得</dt><dd>' + esc(formatLandWan(selectedParcel.sellQuoteYen)) + '</dd></div>'
        + '<div><dt>预计月租金</dt><dd class="is-up">+' + esc(multiWan(estRentYen)) + ' 万/月</dd></div>'
        + (selectedParcel.owned
          ? '<div><dt>公司公示价值</dt><dd>' + esc(formatLandWan(selectedParcel.reportedValueYen)) + '</dd></div>'
            + (selectedParcel.pendingRevaluationValueYen > 0
              ? '<div><dt>公示中</dt><dd>第 ' + num(selectedParcel.pendingRevaluationEffectiveTurnIndex + 1)
                + ' 回合生效 · ' + esc(formatLandWan(selectedParcel.pendingRevaluationValueYen)) + '</dd></div>'
              : '')
            + '<div><dt>购入成本 / 浮盈</dt><dd class="' + (selectedParcel.unrealizedPnlYen >= 0 ? 'is-up' : 'is-down') + '">'
            + esc(formatLandWan(selectedParcel.costYen)) + ' / ' + esc(multiWan(selectedParcel.unrealizedPnlYen)) + ' 万</dd></div>'
          : '<div><dt>当前可用现金</dt><dd class="' + (canAfford ? 'is-up' : 'is-down') + '">'
            + esc(O.formatNumber(account.cash)) + ' 万元</dd></div>')
        + '</dl>'
        + '<input type="hidden" id="land-buy-id" value="' + esc(selectedParcel.parcelId) + '">'
        + '<input type="hidden" id="land-sell-id" value="' + esc(selectedParcel.parcelId) + '">'
        + '<input type="hidden" id="land-revalue-id" value="' + esc(selectedParcel.parcelId) + '">'
        + '<div class="land-detail-actions">'
        + (!selectedParcel.owned
          ? '<button type="button" class="order-submit-btn is-buy" data-action="buyLand">整块购入此地块</button>'
          : '<button type="button" class="order-submit-btn is-sell" data-action="sellLand">直接整块出售</button>'
            + '<button type="button" class="land-service-btn" data-action="sellLandService">经 B-003 银行窗口出售</button>'
            + (selectedParcel.pendingRevaluationValueYen > 0
              ? '<button type="button" class="land-service-btn" disabled>重估公示中</button>'
              : '<button type="button" class="land-service-btn" data-action="revalueLand">重估并公示当前地价</button>'))
        + '</div>'
        + '</section>';
    }

    return '<div class="land-desk" data-multi-route="land" aria-label="3D 地产交易地图">'
      + '<div class="land-map-stage terminal-panel">'
      + '<div class="land-map-toolbar">'
      + '<div class="land-map-legend">'
      + '<span><i class="swatch is-avail"></i>可购买</span>'
      + '<span><i class="swatch is-owned"></i>已持有</span>'
      + '<span><i class="swatch is-sel"></i>当前选中</span>'
      + '</div>'
      + '<div class="land-camera-presets" role="group" aria-label="快捷视角">'
      + '<button type="button" data-ui-action="fly-land-preset" data-preset="marunouchi">丸之内·银座</button>'
      + '<button type="button" data-ui-action="fly-land-preset" data-preset="shinjuku">西新宿</button>'
      + '<button type="button" data-ui-action="fly-land-preset" data-preset="bay">东京湾</button>'
      + '<button type="button" data-ui-action="fly-land-preset" data-preset="west">城西·多摩川</button>'
      + '<button type="button" data-ui-action="fly-land-preset" data-preset="yokohama">横滨港</button>'
      + '<button type="button" data-ui-action="fly-land-preset" data-preset="full">全图</button>'
      + '</div></div>'
      + '<div class="land-3d-viewport">'
      + '<div id="land-3d-canvas-host" class="land-3d-canvas-host"></div>'
      + '<div id="land-3d-pins" class="land-3d-pins" aria-label="地块浮标"></div>'
      + '<div class="land-3d-hint">左键旋转 · 右键平移 · 滚轮缩放 · 点击 3D 建筑或浮标选地</div>'
      + '</div></div>'
      + '<aside class="land-side-rail">'
      + detailCardHtml
      + '<section class="terminal-panel land-pool-card">'
      + '<div class="panel-heading"><div><span class="panel-kicker">LAND COLLATERAL</span><h3>土地抵押池</h3></div>'
      + '<button type="button" class="link-btn" data-tab="loans">去贷款 →</button></div>'
      + '<dl class="order-summary">'
      + '<div><dt>持有地产市值</dt><dd>' + esc(O.formatNumber(account.landValue)) + ' 万</dd></div>'
      + '<div><dt>土地池授信额度</dt><dd>' + esc(multiWan(landPool.capacityYen)) + ' 万</dd></div>'
      + '<div><dt>已借 / 可借</dt><dd>' + esc(multiWan(landPool.debtYen)) + ' / <strong class="is-up">' + esc(multiWan(landPool.availableYen)) + ' 万</strong></dd></div>'
      + '</dl></section>'
      + '<section class="terminal-panel land-directory-card">'
      + '<div class="land-filter-bar">' + filterBtns + '</div>'
      + '<div class="land-list-scroll">' + listHtml + '</div>'
      + '</section>'
      + '</aside>'
      + '</div>';
  }

  function renderMultiLoans(state, ui) {
    var view = window.EngineMulti.getView(state);
    var account = G.overviewSource.getAccount(state);
    var stockPool = view.pools.stock;
    var landPool = view.pools.land;
    var unsecured = view.pools.unsecured;

    var loanOptions = '';
    for (var i = 0; i < view.products.length; i++) {
      var prod = view.products[i];
      if (prod.type === 'loan') {
        loanOptions += '<option value="' + esc(prod.id) + '">'
          + esc(prod.id + ' · ' + prod.name + '（可借 ' + multiWan(prod.availableYen) + ' 万）') + '</option>';
      }
    }

    var contracts = sortedLoanContracts(view);
    var selectedContract = resolveLoanContract(contracts, ui && ui.loanContractSelected);
    var selectedContractId = selectedContract ? selectedContract.contractId : '';
    var shortContractRail = '';
    var stockContractRail = '';
    var landContractRail = '';
    var shortContractCount = 0;
    var stockContractCount = 0;
    var landContractCount = 0;
    var repayOptions = '';
    for (var j = 0; j < contracts.length; j++) {
      var c = contracts[j];
      var owedYen = c.principalYen + c.unpaidInterestYen;
      var contractCard = renderLoanContractCard(c, c.contractId === selectedContractId);
      if (c.isShortTerm) {
        shortContractRail += contractCard;
        shortContractCount += 1;
      }
      if (c.poolId === 'stock') {
        stockContractRail += contractCard;
        stockContractCount += 1;
      } else if (c.poolId === 'land') {
        landContractRail += contractCard;
        landContractCount += 1;
      }
      if (c.status !== 'closed' && owedYen > 0) {
        repayOptions += '<option value="' + esc(c.contractId) + '"'
          + (c.contractId === selectedContractId ? ' selected' : '') + '>'
          + esc(c.contractId + ' · ' + c.productId + '（应还 ' + multiWan(owedYen) + ' 万）') + '</option>';
      }
    }

    return '<section class="portfolio-section loans-panel" data-multi-route="loans" aria-labelledby="loan-route-title">'
      + '<header class="portfolio-section-head">'
      + '<span class="panel-kicker">CREDIT DESK · ENGINE MULTI</span>'
      + '<h2 id="loan-route-title">贷款与抵押池</h2>'
      + '<p class="hint">点选左右合同可固定并填入还款栏位；短期合同在最左栏汇总，合同条款冻结后按指定合同先息后本还款。</p>'
      + '</header>'
      + '<div class="portfolio-layout loan-layout">'
      + '<aside class="terminal-panel portfolio-panel portfolio-side" aria-label="短期贷款合同" data-loan-rail="short">'
      + '<div class="portfolio-side-head"><div><span class="panel-kicker">SHORT TERM</span><h3>短期贷款</h3></div>'
      + '<span class="panel-tag">' + shortContractCount + ' 笔</span></div>'
      + '<div class="portfolio-side-list">' + (shortContractRail || '<p class="portfolio-empty">当前暂无短期贷款。</p>') + '</div>'
      + '</aside>'
      + '<aside class="terminal-panel portfolio-panel portfolio-side" aria-label="股票贷款合同" data-loan-rail="stock">'
      + '<div class="portfolio-side-head"><div><span class="panel-kicker">STOCK LOANS</span><h3>股票贷款合同</h3></div>'
      + '<span class="panel-tag">' + stockContractCount + ' 笔</span></div>'
      + '<div class="portfolio-side-list">' + (stockContractRail || '<p class="portfolio-empty">当前暂无股票贷款合同。</p>') + '</div>'
      + '</aside>'
      + '<div class="terminal-panel portfolio-panel portfolio-center">'
      + '<div class="stat-grid">'
      + stat('负债总额（万元）', esc(multiWan(view.totalDebtYen)), '未付利息 ' + esc(multiWan(view.totalUnpaidInterestYen)) + ' 万')
      + stat('可贷总额（万元）', esc(O.formatNumber(account.availableBorrow)), '股票 / 地产 / 无抵押三池合计')
      + stat('股票贷款额度（万元）', esc(multiWan(stockPool.availableYen)), '含自有公司股权 · 授信 ' + esc(multiWan(stockPool.capacityYen)) + ' / 已借 ' + esc(multiWan(stockPool.debtYen)))
      + stat('地产贷款额度（万元）', esc(multiWan(landPool.availableYen)), '授信 ' + esc(multiWan(landPool.capacityYen)) + ' / 已借 ' + esc(multiWan(landPool.debtYen)))
      + stat('无抵押授信额度（万元）', esc(multiWan(unsecured.availableYen)), 'B-001 独立授信')
      + stat('当前现金（万元）', esc(multiWan(view.cashYen)), '可用现金')
      + '</div>'
      + '<h3>申请借款与按合同还款</h3>'
      + '<div class="actions-grid"><div class="action-card">'
      + '<div class="field"><label for="loan-product-id">贷款产品</label>'
      + '<div class="field-control"><select id="loan-product-id">' + loanOptions + '</select></div></div>'
      + '<div class="field"><label for="loan-borrow-amount">借款金额（万元）</label>'
      + '<div class="field-control">'
      + '<input id="loan-borrow-amount" type="number" min="1" step="1" inputmode="decimal" autocomplete="off" placeholder="万元">'
      + '<button type="button" data-action="borrow">申请借款</button>'
      + '</div><p class="hint">按当前短债占比拆分为真实的短期/长期冻结条款合同。</p></div>'
      + '<div class="field"><label for="loan-repay-contract">指定合同还款</label>'
      + '<div class="field-control"><select id="loan-repay-contract">' + repayOptions + '</select></div></div>'
      + '<div class="field"><label for="loan-repay-amount">还款金额（万元）</label>'
      + '<div class="field-control">'
      + '<input id="loan-repay-amount" type="number" min="1" step="1" inputmode="decimal" autocomplete="off" placeholder="万元">'
      + '<button type="button" data-action="repay"' + (repayOptions ? '' : ' disabled') + '>按合同还款</button>'
      + '<button type="button" data-action="repayFull"' + (repayOptions ? '' : ' disabled') + '>全额结清该合同</button>'
      + '</div><p class="hint">仅扣减所选合同（先息后本），绝不改写其余合同条款。</p></div>'
      + '</div></div>'
      + '<div class="portfolio-viewer-slot" aria-label="合同查看器">'
      + renderLoanContractViewer(selectedContract)
      + '</div>'
      + '</div>'
      + '<aside class="terminal-panel portfolio-panel portfolio-side" aria-label="地产贷款合同" data-loan-rail="land">'
      + '<div class="portfolio-side-head"><div><span class="panel-kicker">LAND LOANS</span><h3>地产贷款合同</h3></div>'
      + '<span class="panel-tag">' + landContractCount + ' 笔</span></div>'
      + '<div class="portfolio-side-list">' + (landContractRail || '<p class="portfolio-empty">当前暂无地产贷款合同。</p>') + '</div>'
      + '</aside>'
      + '</div>'
      + '</section>';
  }

  function renderMultiEnded(state, notice) {
    var header = G.overviewSource.getHeader(state);
    var account = G.overviewSource.getAccount(state);
    var reason = header.endReasonLabel || header.endReason || '';
    return '<div class="terminal-page">' + renderTopbar(state, 'overview', false)
      + '<div class="page-content legacy-page">' + renderNotice(notice)
      + '<section class="panel verdict engine-multi-verdict" role="status" data-engine-multi-ended>'
      + '<span class="panel-kicker">ENGINE MULTI · 72 TURNS</span>'
      + '<h2>本局结束</h2>'
      + '<p>' + esc(header.endReason) + ' · ' + esc(reason) + '。</p>'
      + '<p class="settle-note">净资产 ' + esc(O.formatNumber(account.equity)) + ' 万元 · 现金 '
      + esc(O.formatNumber(account.cash)) + ' 万元 · 总债务 ' + esc(O.formatNumber(account.debt))
      + ' 万元 · 累计强平 ' + esc(O.formatNumber(account.forcedSaleCount)) + ' 次</p>'
      + '<div class="settle-row"><button type="button" class="primary" data-action="restart">重新开始</button></div>'
      + '</section></div></div>';
  }

  // Phase 1 of the main-UI integration only exposes the overview (monthly
  // advance). Other routes must not keep rendering the legacy ledger.
  function renderEngineV2RouteNotice(state, active, notice) {
    return '<div class="terminal-page">' + renderTopbar(state, active, true)
      + '<div class="page-content legacy-page">' + renderNotice(notice)
      + '<section class="route-card engine-v2-route-card" data-engine-v2-route="' + esc(active)
      + '" aria-labelledby="engine-v2-route-title">'
      + '<span class="panel-kicker">ENGINE V2 · PHASE 1</span>'
      + '<h1 id="engine-v2-route-title">该页将在下一阶段接入新引擎</h1>'
      + '<p class="route-lead">当前新引擎预览只有总览与月度结算。股票详情、独立贷款页、地产、多资产和交易表单尚未迁移；这里不会显示旧引擎账本。</p>'
      + '<div class="route-actions"><button type="button" class="primary" data-tab="overview">返回总览</button></div>'
      + '</section></div></div>';
  }

  function renderEngineV2Ended(state, notice) {
    var header = G.overviewSource.getHeader(state);
    var account = G.overviewSource.getAccount(state);
    var reason = header.endReasonLabel || header.endReason || '';
    return '<div class="terminal-page">' + renderTopbar(state, 'overview', false)
      + '<div class="page-content legacy-page">' + renderNotice(notice)
      + '<section class="panel verdict engine-v2-verdict" role="status" data-engine-v2-ended>'
      + '<span class="panel-kicker">ENGINE V2 · PHASE 1</span>'
      + '<h2>本局结束</h2>'
      + '<p>' + esc(header.endReason) + ' · ' + esc(reason) + '。本局结果由新引擎 Phase 1 月度结算产生。</p>'
      + '<p class="settle-note">净资产 ' + esc(O.formatNumber(account.equity)) + ' 万元 · 现金 '
      + esc(O.formatNumber(account.cash)) + ' 万元 · 池债务 ' + esc(O.formatNumber(account.debt))
      + ' 万元 · 累计强平 ' + esc(O.formatNumber(account.forcedSaleCount)) + ' 次</p>'
      + '<div class="settle-row"><button type="button" class="primary" data-action="restart">重新开始</button></div>'
      + '</section></div></div>';
  }

  function formatSavedAt(value) {
    var date = new Date(value);
    if (!value || isNaN(date.getTime())) return String(value || '');
    function pad(n) { return n < 10 ? '0' + n : String(n); }
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate())
      + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes());
  }

  function renderSaveSlot(slot) {
    var savedAt = slot.savedAt ? formatSavedAt(slot.savedAt) : '';
    return '<li class="save-slot">'
      + '<div class="save-slot-main">'
      + '<strong>' + esc(slot.name) + '</strong>'
      + '<span>第 ' + slot.round + ' / ' + slot.totalTurns + ' 回合 · ' + esc(slot.monthLabel)
      + ' · 净资产 ' + esc(multiWan(slot.netWorthYen)) + ' 万元</span>'
      + (savedAt ? '<small>保存于 ' + esc(savedAt) + '</small>' : '')
      + '</div>'
      + '<button type="button" class="primary" data-ui-action="load-save-slot"'
      + ' data-save-slot-id="' + esc(slot.id) + '"'
      + ' aria-label="读取存档 ' + esc(slot.name) + '">读取</button>'
      + '</li>';
  }

  R.saveDialog = function (state, saveUi) {
    var header = G.overviewSource.getHeader(state);
    var account = G.overviewSource.getAccount(state);
    var tab = saveUi && saveUi.tab === 'load' ? 'load' : 'save';
    var slots = saveUi && Array.isArray(saveUi.slots) ? saveUi.slots : [];
    var slotItems = '';
    for (var i = 0; i < slots.length; i++) slotItems += renderSaveSlot(slots[i]);
    var slotList = slotItems
      ? '<ul class="save-slot-list">' + slotItems + '</ul>'
      : '<p class="save-empty">还没有载入任何档位；可以在“保存”页导出，或在“读取”页选择 JSON 文件。</p>';
    var tabs = '<div class="save-tabs" role="tablist" aria-label="存档操作">'
      + '<button type="button" class="save-tab' + (tab === 'save' ? ' is-active' : '')
      + '" role="tab" aria-selected="' + (tab === 'save' ? 'true' : 'false')
      + '" data-ui-action="set-save-tab" data-save-tab="save">保存</button>'
      + '<button type="button" class="save-tab' + (tab === 'load' ? ' is-active' : '')
      + '" role="tab" aria-selected="' + (tab === 'load' ? 'true' : 'false')
      + '" data-ui-action="set-save-tab" data-save-tab="load">读取</button>'
      + '</div>';
    var savePanel = '<div class="save-panel">'
      + '<p class="save-current">当前：第 ' + header.round + ' / ' + header.turns + ' 回合 · '
      + esc(header.monthLabel) + ' · 净资产 ' + esc(O.formatNumber(account.equity)) + ' 万元</p>'
      + '<label class="save-name-field" for="save-slot-name">存档名称'
      + '<input id="save-slot-name" data-save-slot-name type="text" maxlength="40" value="'
      + esc(saveUi && saveUi.slotName ? saveUi.slotName : '')
      + '" placeholder="例如：贷款前 / 第3回合" autocomplete="off"></label>'
      + '<div class="save-actions"><button type="button" class="primary" data-ui-action="export-save-file">'
      + '导出 JSON 存档文件</button></div>'
      + '<p class="save-hint">每次保存生成一个独立 JSON 文件；关闭页面后，用“读取”重新选择该文件即可继续。</p>'
      + '</div>';
    var loadPanel = '<div class="save-panel">'
      + '<div class="save-actions"><button type="button" class="primary" data-ui-action="pick-save-files">'
      + '选择 JSON 存档文件</button></div>'
      + '<p class="save-hint">可一次选择多个 JSON 文件，再在下方选择要读取的档位。</p>'
      + '</div>';
    return '<div class="modal-backdrop save-backdrop" data-save-dialog-backdrop>'
      + '<section class="modal save-modal" role="dialog" aria-modal="true" aria-labelledby="save-dialog-title">'
      + '<h2 id="save-dialog-title">存档与读档</h2>'
      + tabs
      + (tab === 'save' ? savePanel : loadPanel)
      + '<div class="save-panel"><h3 class="save-slot-title">本次会话的档位</h3>' + slotList + '</div>'
      + (saveUi && saveUi.notice ? '<p class="notice" role="alert">' + esc(saveUi.notice) + '</p>' : '')
      + '<div class="modal-actions"><button type="button" data-ui-action="close-save-dialog">关闭</button></div>'
      + '</section></div>';
  };

  R.app = function (state, notice, view, ui) {
    if (isEngineMultiState(state)) {
      var activeMulti = normalizeView(view);
      if (state.ended) return renderMultiEnded(state, notice);
      if (activeMulti === 'overview') return renderTerminalOverview(state, notice, ui);
      var multiContent = '';
      if (activeMulti === 'assets') multiContent = renderMultiAssets(state, ui);
      else if (activeMulti === 'stocks') multiContent = renderMultiStocks(state, ui);
      else if (activeMulti === 'land') multiContent = renderMultiLand(state, ui);
      else if (activeMulti === 'loans') multiContent = renderMultiLoans(state, ui);
      else if (activeMulti === 'valuation') multiContent = renderMultiValuation(state, ui);
      else return renderTerminalOverview(state, notice, ui);
      var narrowPage = activeMulti === 'assets' || activeMulti === 'loans' || activeMulti === 'valuation';
      return '<div class="terminal-page">' + renderTopbar(state, activeMulti, true)
        + '<div class="page-content' + (narrowPage ? ' page-content-narrow' : '') + '">'
        + renderNotice(notice) + multiContent + '</div></div>';
    }

    if (isEngineV2State(state)) {
      var activeV2 = normalizeView(view);
      if (state.ended) return renderEngineV2Ended(state, notice);
      if (activeV2 !== 'overview') return renderEngineV2RouteNotice(state, activeV2, notice);
      return renderTerminalOverview(state, notice, ui);
    }

    if (!state || !state.metrics || !state.env) {
      return '<section class="panel"><p class="notice">游戏状态无效。</p></section>';
    }

    var active = normalizeView(view);

    if (state.over) {
      return '<div class="terminal-page">' + renderTopbar(state, active, false)
        + '<div class="page-content legacy-page">' + renderNotice(notice)
        + renderSummary(state) + renderGameOver(state) + '</div></div>';
    }

    if (state.flags.interestShort) {
      return '<div class="terminal-page">' + renderTopbar(state, active, false)
        + '<div class="page-content legacy-page">' + renderNotice(notice)
        + renderSummary(state) + '</div>' + renderInterestDialog(state) + '</div>';
    }

    if (active === 'overview') {
      return renderTerminalOverview(state, notice, ui);
    }

    var content = '';
    if (active === 'stocks') content = renderStocks(state);
    else if (active === 'land') content = renderLand(state);
    else content = renderSimplePage(state, active);

    return '<div class="terminal-page">' + renderTopbar(state, active, true)
      + '<div class="page-content">' + renderNotice(notice) + content + '</div></div>';
  };

  R.views = VIEWS.slice();
  G.render = R;
})(window.Game = window.Game || {});
