(function (G) {
  'use strict';

  // Runtime mode switch for the terminal shell.
  // - Default on index.html (where legacy scripts are no longer loaded) is
  //   'multi' (src/engine/multi -> window.EngineMulti).
  // - ?engine=v2 selects the frozen Phase 1 single-asset preview (window.EngineV2).
  // - ?engine=legacy (or a test sandbox that explicitly loads legacy scripts
  //   without ?engine=multi) keeps the archived legacy path runnable.
  var currentMode = 'legacy';

  function runtime() {
    return typeof window !== 'undefined' && window.EngineV2 ? window.EngineV2 : null;
  }

  function multiRuntime() {
    return typeof window !== 'undefined' && window.EngineMulti ? window.EngineMulti : null;
  }

  function hasLegacyRuntime() {
    return !!(G.state && typeof G.state.initState === 'function');
  }

  function detectFromLocation(locationLike) {
    var loc = locationLike;
    if (!loc && typeof window !== 'undefined') loc = window.location;
    if (loc && typeof loc.search === 'string') {
      var match = /(?:^|[?&])engine=([^&]*)/.exec(loc.search);
      if (match) {
        var value = match[1];
        try { value = decodeURIComponent(value); } catch (_) {}
        if (value === 'v2') return 'v2';
        if (value === 'multi') return 'multi';
        if (value === 'legacy') return 'legacy';
      }
    }
    if (!hasLegacyRuntime() && multiRuntime()) return 'multi';
    return 'legacy';
  }

  function setMode(mode) {
    if (mode === 'multi' && multiRuntime()) {
      currentMode = 'multi';
    } else if (mode === 'v2' && runtime()) {
      currentMode = 'v2';
    } else if (hasLegacyRuntime()) {
      currentMode = 'legacy';
    } else if (multiRuntime()) {
      currentMode = 'multi';
    } else if (runtime()) {
      currentMode = 'v2';
    } else {
      currentMode = 'legacy';
    }
    return currentMode;
  }

  function getMode() {
    return currentMode;
  }

  function isActive() {
    return currentMode === 'v2';
  }

  function isMultiActive() {
    return currentMode === 'multi';
  }

  // Phase 1 single-asset EngineV2 GameState (schemaVersion 1).
  function isV2State(state) {
    return !!(state && typeof state === 'object'
      && state.schemaVersion === 1
      && typeof state.monthIndex === 'number'
      && typeof state.cashYen === 'number'
      && state.market && state.position && state.config
      && Array.isArray(state.contracts)
      && !state.metrics);
  }

  // Multi-asset EngineMulti GameState (schemaVersion 2).
  function isMultiState(state) {
    return !!(state && typeof state === 'object'
      && state.schemaVersion === 2
      && typeof state.turnIndex === 'number'
      && typeof state.cashYen === 'number'
      && state.scenario && state.markets && state.positions && state.land
      && Array.isArray(state.contracts)
      && !state.metrics);
  }

  function isV2Context(state) {
    return isV2State(state) || (currentMode === 'v2' && !!runtime());
  }

  function isMultiContext(state) {
    return isMultiState(state) || (currentMode === 'multi' && !!multiRuntime());
  }

  function createInitialState() {
    var rt = runtime();
    if (!rt) throw new Error('EngineV2 runtime 未加载');
    return rt.createGame(rt.defaultPhase1Config);
  }

  function detectScenarioFromLocation(locationLike) {
    var loc = locationLike;
    if (!loc && typeof window !== 'undefined') loc = window.location;
    if (loc && typeof loc.search === 'string') {
      var match = /(?:^|[?&])scenario=([^&]*)/.exec(loc.search);
      if (match) {
        var value = match[1];
        try { value = decodeURIComponent(value); } catch (_) {}
        if (value === 'legacy') return 'legacy';
      }
    }
    return 'real';
  }

  function createMultiInitialState(scenarioKey) {
    var rt = multiRuntime();
    if (!rt) throw new Error('EngineMulti runtime 未加载');
    var key = scenarioKey || detectScenarioFromLocation();
    var scenario = (key === 'legacy' || !rt.REAL_JAPAN72_SCENARIO)
      ? rt.LEGACY72_SCENARIO
      : rt.REAL_JAPAN72_SCENARIO;
    return rt.createGame(scenario);
  }

  var SAVE_FILE_FORMAT = 'bubble-economy-save';
  var SAVE_FILE_VERSION = 1;

  function encodeSaveFile(state, slotName, savedAt) {
    var rt = multiRuntime();
    if (!rt) throw new Error('EngineMulti runtime 未加载');
    return JSON.stringify({
      format: SAVE_FILE_FORMAT,
      version: SAVE_FILE_VERSION,
      slotName: typeof slotName === 'string' ? slotName : '',
      savedAt: typeof savedAt === 'string' ? savedAt : new Date().toISOString(),
      state: JSON.parse(rt.serializeState(state))
    });
  }

  function decodeSaveFile(text) {
    var rt = multiRuntime();
    if (!rt) throw new Error('EngineMulti runtime 未加载');
    var parsed;
    try {
      parsed = JSON.parse(text);
    } catch (_) {
      throw new Error('不是有效的 JSON 文件');
    }
    if (!parsed || typeof parsed !== 'object'
      || parsed.format !== SAVE_FILE_FORMAT
      || parsed.version !== SAVE_FILE_VERSION) {
      throw new Error('不是本游戏的新版存档文件');
    }
    if (!parsed.state || typeof parsed.state !== 'object') {
      throw new Error('存档缺少状态数据');
    }
    return {
      slotName: typeof parsed.slotName === 'string' ? parsed.slotName.trim().slice(0, 40) : '',
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : '',
      state: rt.deserializeState(JSON.stringify(parsed.state))
    };
  }

  var ERROR_TEXT = {
    GAME_OVER: '本局已结束，不能继续结算或交易。',
    STALE_REVISION: '页面状态已过期，请重试。',
    INVALID_COMMAND_ID: '操作编号无效，请重试。',
    INVALID_REVISION: '内部版本号无效，请重试。',
    INVALID_QUANTITY: '请输入大于 0 的整数数量。',
    INVALID_AMOUNT: '请输入大于 0 的整数金额。',
    INSUFFICIENT_CASH: '当前现金不足，无法完成操作。',
    INSUFFICIENT_POSITION: '持仓股数不足，无法卖出。',
    INSUFFICIENT_CREDIT: '超出该抵押池或授信产品的当前可借额度。',
    NO_LIQUIDITY: '当前市场深度不足，无法成交。',
    LAND_ALREADY_OWNED: '该地块已持有，不能重复购买。',
    LAND_NOT_OWNED: '未持有该地块，无法出售。',
    NOT_A_LOAN_PRODUCT: '该产品是服务窗口，不是贷款产品。',
    UNKNOWN_CONTRACT: '未找到指定贷款合同。',
    CONTRACT_CLOSED: '该贷款合同已结清。',
    OVERPAYMENT: '还款金额超出该合同当前应还余额。',
    NEWS_LOCKED: '该公告尚未到解锁回合。',
    ASSET_NOT_LISTED: '该股票尚未挂牌上市，暂不可交易。',
    OVERFLOW: '金额或数量超出引擎安全整数范围。',
    MONEY_LIMIT: '金额超过引擎技术上限。',
    QUANTITY_LIMIT: '数量超过引擎技术上限。',
    INVALID_SAVE: '存档文件无效或版本不兼容。'
  };

  function formatError(error) {
    var code = error && error.code ? String(error.code) : 'UNKNOWN';
    var message = error && error.message ? String(error.message) : '';
    var mapped = ERROR_TEXT[code];
    if (mapped) return mapped + '（' + code + '）';
    if (message) return message + '（' + code + '）';
    return '新引擎操作失败（' + code + '）';
  }

  G.engineV2Mode = {
    detectFromLocation: detectFromLocation,
    setMode: setMode,
    getMode: getMode,
    isActive: isActive,
    isMultiActive: isMultiActive,
    isV2State: isV2State,
    isMultiState: isMultiState,
    isV2Context: isV2Context,
    isMultiContext: isMultiContext,
    runtime: runtime,
    multiRuntime: multiRuntime,
    createInitialState: createInitialState,
    createMultiInitialState: createMultiInitialState,
    encodeSaveFile: encodeSaveFile,
    decodeSaveFile: decodeSaveFile,
    formatError: formatError
  };
})(window.Game = window.Game || {});
