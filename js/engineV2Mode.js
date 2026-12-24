(function (G) {
  'use strict';

  // Runtime mode switch for the v2 terminal preview. The new engine runtime is
  // built separately (public/engine-v2/runtime.js -> window.EngineV2) and this
  // file only holds the page-level mode + tiny browser glue. Mutations still go
  // exclusively through EngineV2.dispatch(state, command, expectedRevision).
  var active = false;

  function runtime() {
    return typeof window !== 'undefined' && window.EngineV2 ? window.EngineV2 : null;
  }

  function detectFromLocation(locationLike) {
    var loc = locationLike;
    if (!loc && typeof window !== 'undefined') loc = window.location;
    if (!loc || typeof loc.search !== 'string') return 'legacy';
    var match = /(?:^|[?&])engine=([^&]*)/.exec(loc.search);
    if (!match) return 'legacy';
    var value = match[1];
    try { value = decodeURIComponent(value); } catch (_) {}
    return value === 'v2' ? 'v2' : 'legacy';
  }

  function setMode(mode) {
    active = mode === 'v2' && !!runtime();
    return active ? 'v2' : 'legacy';
  }

  function isActive() {
    return active;
  }

  // Engine v2 GameState has a schemaVersion + monthIndex + market and none of
  // the legacy run-time fields. This predicate never reads legacy state.
  function isV2State(state) {
    return !!(state && typeof state === 'object'
      && state.schemaVersion === 1
      && typeof state.monthIndex === 'number'
      && typeof state.cashYen === 'number'
      && state.market && state.position && state.config
      && Array.isArray(state.contracts)
      && !state.metrics);
  }

  // A v2 state can be recognized even when the provider is called directly
  // from tests without main.js having activated the mode.
  function isV2Context(state) {
    return isV2State(state) || (active && !!runtime());
  }

  function createInitialState() {
    var rt = runtime();
    if (!rt) throw new Error('EngineV2 runtime 未加载');
    return rt.createGame(rt.defaultPhase1Config);
  }

  var ERROR_TEXT = {
    GAME_OVER: '本局已结束，不能继续结算。',
    STALE_REVISION: '页面状态已过期，请重试。',
    INVALID_COMMAND_ID: '操作编号无效，请重试。',
    INVALID_REVISION: '内部版本号无效，请重试。',
    OVERFLOW: '金额或数量超出引擎安全整数范围。',
    MONEY_LIMIT: '金额超过引擎技术上限。',
    QUANTITY_LIMIT: '数量超过引擎技术上限。'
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
    isActive: isActive,
    isV2State: isV2State,
    isV2Context: isV2Context,
    runtime: runtime,
    createInitialState: createInitialState,
    formatError: formatError
  };
})(window.Game = window.Game || {});
