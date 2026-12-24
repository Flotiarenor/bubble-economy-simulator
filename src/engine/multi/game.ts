import { InvariantError, RuleError } from '../errors';
import {
  BP,
  assertSafeInteger,
  assertNonNegativeSafeInteger,
  mulDivFloorUnsigned,
  priceDeviationBp,
  requirePositiveSafeInteger,
  safeAdd,
  safeMul,
} from '../math';
import {
  POOL_IDS,
  assetConcentrationBp,
  assetLadderTotals,
  capPriceForAsset,
  currentReferencePrice,
  executeAssetOrder,
  externalInventoryTotal,
  openInitialAssetMarket,
  refreshAssetMarketAtClose,
} from './market';
import { validateScenario } from './scenario';
import type {
  MultiCommand,
  MultiCommandReceipt,
  MultiDispatchResult,
  MultiEngineEvent,
  MultiGameState,
  MultiGameView,
  MultiMonthPositionSnapshot,
  MultiMonthReport,
  MultiStockAssetDefinition,
  MultiStockScenario,
  ScenarioActDefinition,
} from './types';

const COMMAND_TYPES: ReadonlySet<string> = new Set(['BuyAsset', 'SellAsset', 'AdvanceMonth']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isEventValue(value: unknown): value is string | number | boolean | null {
  return (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  );
}

function assertEventValueRecord(value: unknown, label: string): asserts value is Record<string, string | number | boolean | null> {
  if (!isRecord(value)) throw new InvariantError(`${label} must be an object`);
  for (const [key, item] of Object.entries(value)) {
    if (!isEventValue(item)) throw new InvariantError(`${label}.${key} is not a valid event value`);
  }
}

function assertMultiEvent(value: unknown, label: string): asserts value is MultiEngineEvent {
  if (!isRecord(value)) throw new InvariantError(`${label} must be an object`);
  if (typeof value.type !== 'string' || value.type.trim() === '') {
    throw new InvariantError(`${label}.type must be a non-empty string`);
  }
  if (!Number.isSafeInteger(value.turnIndex) || (value.turnIndex as number) < 0) {
    throw new InvariantError(`${label}.turnIndex must be a non-negative safe integer`);
  }
  assertEventValueRecord(value.details, `${label}.details`);
}

function assertMultiEventArray(value: unknown, label: string): asserts value is MultiEngineEvent[] {
  if (!Array.isArray(value)) throw new InvariantError(`${label} must be an array`);
  value.forEach((item, index) => assertMultiEvent(item, `${label}[${index}]`));
}

export function monthLabelForTurn(scenario: MultiStockScenario, turnIndex: number): string {
  const total = scenario.calendar.startYear * 12 + (scenario.calendar.startMonth - 1) + turnIndex;
  const year = Math.floor(total / 12);
  const month = (total % 12) + 1;
  return `${year}-${String(month).padStart(2, '0')}`;
}

export function actForTurn(scenario: MultiStockScenario, turnIndex: number): ScenarioActDefinition {
  const act = scenario.acts.find((item) => turnIndex >= item.firstTurn && turnIndex <= item.lastTurn);
  if (!act) throw new InvariantError(`no act covers turn ${turnIndex}`);
  return act;
}

export function currentActForState(state: MultiGameState): ScenarioActDefinition | null {
  if (state.scenario.turns === 0) return null;
  const turn = state.ended ? state.scenario.turns - 1 : Math.min(state.turnIndex, state.scenario.turns - 1);
  return actForTurn(state.scenario, turn);
}

function scenarioAsset(scenario: MultiStockScenario, assetId: string): MultiStockAssetDefinition {
  const asset = scenario.assets.find((item) => item.id === assetId);
  if (!asset) throw new RuleError('UNKNOWN_ASSET', `Unknown asset ${assetId}`);
  return asset;
}

export function computeStockIndex(state: MultiGameState, useReference = false): number {
  let index = 0;
  for (const asset of state.scenario.assets) {
    const price = useReference
      ? currentReferencePrice(state, asset.id)
      : state.markets[asset.id]!.priceYen;
    index = safeAdd(
      index,
      mulDivFloorUnsigned(asset.indexWeightBp, price, asset.initialReferencePriceYen, 'stock index contribution'),
      'stock index',
    );
  }
  return index;
}

function netWorthYen(state: MultiGameState): number {
  let total = state.cashYen;
  for (const asset of state.scenario.assets) {
    const position = state.positions[asset.id]!;
    total = safeAdd(total, safeMul(position.qty, state.markets[asset.id]!.priceYen, 'position market value'), 'net worth');
  }
  return total;
}

export function createGame(inputScenario: MultiStockScenario): MultiGameState {
  validateScenario(inputScenario);
  const scenario = structuredClone(inputScenario);
  const positions: MultiGameState['positions'] = {};
  const markets: MultiGameState['markets'] = {};
  for (const asset of scenario.assets) {
    positions[asset.id] = { qty: 0, costYen: 0 };
    markets[asset.id] = {
      priceYen: asset.initialReferencePriceYen,
      volatilityBp: asset.market.initialVolatilityBp,
      inventories: {
        core: asset.market.core.initialInventoryQty,
        trend: asset.market.trend.initialInventoryQty,
        value: asset.market.value.initialInventoryQty,
        riskAverse: asset.market.riskAverse.initialInventoryQty,
        backstop: 0,
      },
      ladder: [],
      nextLadderOrderId: 1,
    };
  }
  const state: MultiGameState = {
    schemaVersion: 2,
    scenario,
    scenarioId: scenario.id,
    rulesVersion: scenario.rulesVersion,
    revision: 0,
    turnIndex: 0,
    ended: false,
    endReason: 'NONE',
    cashYen: scenario.initialCashYen,
    positions,
    markets,
    rng: { seed: scenario.gameplaySeed, state: scenario.gameplaySeed, drawCount: 0 },
    journal: [],
    reports: [],
    receipts: {},
  };
  for (const asset of scenario.assets) openInitialAssetMarket(state, asset.id);
  validateState(state);
  return state;
}

function fingerprint(command: MultiCommand): string {
  switch (command.type) {
    case 'BuyAsset':
    case 'SellAsset':
      return JSON.stringify({ type: command.type, assetId: command.assetId, qty: command.qty });
    case 'AdvanceMonth':
      return JSON.stringify({ type: command.type });
  }
}

function validateCommandId(command: MultiCommand): void {
  if (typeof command.commandId !== 'string' || command.commandId.trim() === '' || command.commandId.length > 200) {
    throw new RuleError('INVALID_COMMAND_ID', 'commandId must be a non-empty string of at most 200 characters');
  }
}

function validateReceiptFingerprint(receipt: Record<string, unknown>, commandType: string, label: string): void {
  if (typeof receipt.commandFingerprint !== 'string' || receipt.commandFingerprint.trim() === '') {
    throw new InvariantError(`${label}.commandFingerprint must be a non-empty string`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(receipt.commandFingerprint);
  } catch {
    throw new InvariantError(`${label}.commandFingerprint must be valid JSON`);
  }
  if (!isRecord(parsed) || parsed.type !== commandType) {
    throw new InvariantError(`${label}.commandFingerprint does not match commandType`);
  }
  const keys = Object.keys(parsed).sort();
  if (commandType === 'BuyAsset' || commandType === 'SellAsset') {
    if (keys.join(',') !== 'assetId,qty,type') {
      throw new InvariantError(`${label}.commandFingerprint has unexpected fields`);
    }
    if (typeof parsed.assetId !== 'string' || parsed.assetId.trim() === '') {
      throw new InvariantError(`${label}.commandFingerprint.assetId is invalid`);
    }
    if (!Number.isSafeInteger(parsed.qty) || (parsed.qty as number) <= 0) {
      throw new InvariantError(`${label}.commandFingerprint.qty is invalid`);
    }
  } else if (keys.join(',') !== 'type') {
    throw new InvariantError(`${label}.commandFingerprint has unexpected fields`);
  }
}

function validateStateShape(state: unknown): asserts state is MultiGameState {
  if (!isRecord(state)) throw new InvariantError('state must be an object');
  if (!isRecord(state.scenario)) throw new InvariantError('state.scenario must be an object');
  if (!isRecord(state.positions)) throw new InvariantError('state.positions must be an object');
  if (!isRecord(state.markets)) throw new InvariantError('state.markets must be an object');
  if (!isRecord(state.receipts)) throw new InvariantError('state.receipts must be an object');
  if (!isRecord(state.rng)) throw new InvariantError('state.rng must be an object');
  if (!Array.isArray(state.journal)) throw new InvariantError('state.journal must be an array');
  if (!Array.isArray(state.reports)) throw new InvariantError('state.reports must be an array');
  if (state.schemaVersion !== 2) throw new InvariantError('unsupported multi-asset state schema');
  if (typeof state.ended !== 'boolean') throw new InvariantError('state.ended must be boolean');
  if (state.endReason !== 'NONE' && state.endReason !== 'HORIZON') {
    throw new InvariantError('state.endReason is invalid for Stage A');
  }
}

function validatePositionsAndMarkets(state: MultiGameState): void {
  const assetIds = state.scenario.assets.map((asset) => asset.id);
  if (Object.keys(state.positions).length !== assetIds.length) throw new InvariantError('positions must contain exactly the scenario assets');
  if (Object.keys(state.markets).length !== assetIds.length) throw new InvariantError('markets must contain exactly the scenario assets');
  for (const asset of state.scenario.assets) {
    const position = state.positions[asset.id];
    const market = state.markets[asset.id];
    if (!position || !market) throw new InvariantError(`missing position or market for ${asset.id}`);
    assertNonNegativeSafeInteger(position.qty, `${asset.id}.position.qty`);
    assertNonNegativeSafeInteger(position.costYen, `${asset.id}.position.costYen`);
    if (position.qty > state.scenario.limits.maxQuantity) throw new InvariantError(`${asset.id} position exceeds quantity limit`);
    if (position.qty === 0 && position.costYen !== 0) throw new InvariantError(`${asset.id} zero position must have zero cost`);
    if (position.costYen > state.scenario.limits.maxMoneyYen) throw new InvariantError(`${asset.id} cost exceeds money limit`);
    assertSafeInteger(market.priceYen, `${asset.id}.market.priceYen`);
    const reference = currentReferencePrice(state, asset.id);
    const cap = capPriceForAsset(asset, reference);
    if (market.priceYen < asset.tickSizeYen || market.priceYen > cap || market.priceYen % asset.tickSizeYen !== 0) {
      throw new InvariantError(`${asset.id}.market.priceYen is outside or misaligned with the price grid`);
    }
    assertNonNegativeSafeInteger(market.volatilityBp, `${asset.id}.market.volatilityBp`);
    if (market.volatilityBp > asset.market.maxVolatilityBp) throw new InvariantError(`${asset.id} volatility exceeds max`);
    if (!isRecord(market.inventories)) throw new InvariantError(`${asset.id}.market.inventories must be an object`);
    for (const id of POOL_IDS) assertSafeInteger(market.inventories[id], `${asset.id}.inventory.${id}`);
    if (!Array.isArray(market.ladder)) throw new InvariantError(`${asset.id}.market.ladder must be an array`);
    assertSafeInteger(market.nextLadderOrderId, `${asset.id}.market.nextLadderOrderId`);
    if (market.nextLadderOrderId < 1) throw new InvariantError(`${asset.id}.market.nextLadderOrderId is invalid`);
    const ids = new Set<number>();
    for (const order of market.ladder) {
      if (!isRecord(order)) throw new InvariantError(`${asset.id} ladder order must be an object`);
      if (!Number.isSafeInteger(order.id) || order.id <= 0 || order.id >= market.nextLadderOrderId) {
        throw new InvariantError(`${asset.id} ladder order id is invalid`);
      }
      if (ids.has(order.id)) throw new InvariantError(`${asset.id} duplicate ladder order id`);
      ids.add(order.id);
      if (order.side !== 'buy' && order.side !== 'sell') throw new InvariantError(`${asset.id} invalid ladder side`);
      if (!POOL_IDS.includes(order.poolId)) throw new InvariantError(`${asset.id} invalid ladder pool`);
      if (order.side === 'buy' && (order.poolId === 'backstop' || order.poolId === 'trend' || order.poolId === 'value')) {
        throw new InvariantError(`${asset.id} unsupported bid pool`);
      }
      if (order.side === 'sell' && (order.poolId === 'trend' || order.poolId === 'value')) {
        throw new InvariantError(`${asset.id} unsupported ask pool`);
      }
      assertSafeInteger(order.priceYen, `${asset.id} ladder price`);
      if (order.priceYen < asset.tickSizeYen || order.priceYen > cap || order.priceYen % asset.tickSizeYen !== 0) {
        throw new InvariantError(`${asset.id} ladder price is outside the asset grid`);
      }
      assertNonNegativeSafeInteger(order.remainingQty, `${asset.id} ladder qty`);
      if (order.remainingQty <= 0) throw new InvariantError(`${asset.id} ladder contains a non-positive order`);
    }
    const external = externalInventoryTotal(state, asset.id);
    if (safeAdd(external, position.qty, 'share conservation') !== asset.market.totalFloatQty) {
      throw new InvariantError(`${asset.id} external inventories plus position must conserve totalFloatQty`);
    }
  }
}

function validateReports(state: MultiGameState): void {
  if (state.reports.length !== state.turnIndex) throw new InvariantError('reports length must equal turnIndex');
  const assetIds = new Set(state.scenario.assets.map((asset) => asset.id));
  state.reports.forEach((raw, index) => {
    const label = `reports[${index}]`;
    if (!isRecord(raw)) throw new InvariantError(`${label} must be an object`);
    if (raw.turnIndex !== index) throw new InvariantError(`${label}.turnIndex must equal its index`);
    if (typeof raw.monthLabel !== 'string' || raw.monthLabel !== monthLabelForTurn(state.scenario, index)) {
      throw new InvariantError(`${label}.monthLabel is invalid`);
    }
    if (raw.actId !== actForTurn(state.scenario, index).id) throw new InvariantError(`${label}.actId is invalid`);
    for (const key of ['referencePricesYen', 'closingPricesYen'] as const) {
      if (!isRecord(raw[key])) throw new InvariantError(`${label}.${key} must be an object`);
      const map = raw[key] as Record<string, unknown>;
      if (Object.keys(map).length !== assetIds.size) throw new InvariantError(`${label}.${key} assets mismatch`);
      for (const [assetId, value] of Object.entries(map)) {
        if (!assetIds.has(assetId)) throw new InvariantError(`${label}.${key} unknown asset`);
        if (!Number.isSafeInteger(value) || (value as number) <= 0) throw new InvariantError(`${label}.${key}.${assetId} invalid`);
      }
    }
    if (!Array.isArray(raw.positions)) throw new InvariantError(`${label}.positions must be an array`);
    raw.positions.forEach((position, positionIndex) => {
      const pLabel = `${label}.positions[${positionIndex}]`;
      if (!isRecord(position)) throw new InvariantError(`${pLabel} must be an object`);
      if (typeof position.assetId !== 'string' || !assetIds.has(position.assetId)) {
        throw new InvariantError(`${pLabel}.assetId is unknown`);
      }
      assertNonNegativeSafeInteger(position.qty, `${pLabel}.qty`);
      assertNonNegativeSafeInteger(position.costYen, `${pLabel}.costYen`);
      assertNonNegativeSafeInteger(position.priceYen, `${pLabel}.priceYen`);
      assertNonNegativeSafeInteger(position.marketValueYen, `${pLabel}.marketValueYen`);
    });
    assertNonNegativeSafeInteger(raw.cashYen, `${label}.cashYen`);
    assertSafeInteger(raw.netWorthYen, `${label}.netWorthYen`);
    assertNonNegativeSafeInteger(raw.stockIndexPoints, `${label}.stockIndexPoints`);
    assertNonNegativeSafeInteger(raw.referenceStockIndexPoints, `${label}.referenceStockIndexPoints`);
    assertMultiEventArray(raw.events, `${label}.events`);
  });
}

function validateReceipts(state: MultiGameState): void {
  if (!isRecord(state.receipts)) throw new InvariantError('receipts must be an object');
  const entries = Object.entries(state.receipts);
  if (entries.length !== state.revision) throw new InvariantError('receipts count must equal revision');
  for (const [key, raw] of entries) {
    if (!isRecord(raw)) throw new InvariantError(`receipts.${key} must be an object`);
    if (raw.commandId !== key) throw new InvariantError(`receipts.${key}.commandId must match its key`);
    if (typeof raw.commandType !== 'string' || !COMMAND_TYPES.has(raw.commandType)) {
      throw new InvariantError(`receipts.${key}.commandType is invalid`);
    }
    validateReceiptFingerprint(raw, raw.commandType, `receipts.${key}`);
    assertSafeInteger(raw.revision, `receipts.${key}.revision`);
    if ((raw.revision as number) < 0 || (raw.revision as number) > state.revision) {
      throw new InvariantError(`receipts.${key}.revision is outside state revision`);
    }
    assertEventValueRecord(raw.summary, `receipts.${key}.summary`);
    assertMultiEventArray(raw.events, `receipts.${key}.events`);
  }
}

export function validateState(state: MultiGameState): void {
  validateStateShape(state);
  try {
    validateScenario(state.scenario);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new InvariantError(`invalid state scenario: ${message}`);
  }
  if (state.scenarioId !== state.scenario.id) throw new InvariantError('scenarioId does not match embedded scenario');
  if (state.rulesVersion !== state.scenario.rulesVersion) throw new InvariantError('rulesVersion does not match embedded scenario');
  assertSafeInteger(state.revision, 'revision');
  assertSafeInteger(state.turnIndex, 'turnIndex');
  if (state.turnIndex < 0 || state.turnIndex > state.scenario.turns) throw new InvariantError('turnIndex out of range');
  if (state.ended) {
    if (state.turnIndex !== state.scenario.turns || state.endReason !== 'HORIZON') {
      throw new InvariantError('ended state must be at turns with HORIZON');
    }
  } else if (state.turnIndex >= state.scenario.turns || state.endReason !== 'NONE') {
    throw new InvariantError('live state must be before turns with endReason NONE');
  }
  assertNonNegativeSafeInteger(state.cashYen, 'cashYen');
  if (state.cashYen > state.scenario.limits.maxMoneyYen) throw new InvariantError('cash exceeds technical money limit');
  validatePositionsAndMarkets(state);
  if (!Number.isSafeInteger(state.rng.seed) || state.rng.seed < 0 || state.rng.seed > 0xffffffff) {
    throw new InvariantError('rng.seed is invalid');
  }
  if (!Number.isSafeInteger(state.rng.state) || state.rng.state < 0 || state.rng.state > 0xffffffff) {
    throw new InvariantError('rng.state is invalid');
  }
  if (!Number.isSafeInteger(state.rng.drawCount) || state.rng.drawCount < 0) throw new InvariantError('rng.drawCount is invalid');
  assertMultiEventArray(state.journal, 'journal');
  validateReports(state);
  validateReceipts(state);
}

function receiptSummary(events: MultiEngineEvent[], command: MultiCommand, state: MultiGameState): Record<string, string | number | boolean | null> {
  if (command.type === 'AdvanceMonth') {
    const closed = events.find((event) => event.type === 'MonthClosed');
    return {
      turnIndex: Number(closed?.details.turnIndex ?? state.turnIndex - 1),
      monthLabel: String(closed?.details.monthLabel ?? ''),
      ended: state.ended,
      endReason: state.endReason,
      cashYen: state.cashYen,
    };
  }
  const trade = events.find((event) => event.type === 'TradeFilled');
  return {
    assetId: command.assetId,
    qtyRequested: command.qty,
    qtyFilled: Number(trade?.details.qty ?? 0),
    finalPriceYen: Number(trade?.details.finalPriceYen ?? 0),
    cashYen: state.cashYen,
    positionQty: state.positions[command.assetId]?.qty ?? 0,
  };
}

function buildReport(
  state: MultiGameState,
  closingTurn: number,
  events: MultiEngineEvent[],
): MultiMonthReport {
  const positions: MultiMonthPositionSnapshot[] = state.scenario.assets.map((asset) => {
    const position = state.positions[asset.id]!;
    return {
      assetId: asset.id,
      qty: position.qty,
      costYen: position.costYen,
      priceYen: state.markets[asset.id]!.priceYen,
      marketValueYen: safeMul(position.qty, state.markets[asset.id]!.priceYen, 'report market value'),
    };
  });
  const referencePricesYen: Record<string, number> = {};
  const closingPricesYen: Record<string, number> = {};
  for (const asset of state.scenario.assets) {
    referencePricesYen[asset.id] = currentReferencePrice(state, asset.id);
    closingPricesYen[asset.id] = state.markets[asset.id]!.priceYen;
  }
  return {
    turnIndex: closingTurn,
    monthLabel: monthLabelForTurn(state.scenario, closingTurn),
    actId: actForTurn(state.scenario, closingTurn).id,
    referencePricesYen,
    closingPricesYen,
    positions,
    cashYen: state.cashYen,
    netWorthYen: netWorthYen(state),
    stockIndexPoints: computeStockIndex(state, false),
    referenceStockIndexPoints: computeStockIndex(state, true),
    events,
  };
}

/** Single public mutation path for the Stage A multi-asset core. */
export function dispatch(state: MultiGameState, command: MultiCommand, expectedRevision?: number): MultiDispatchResult {
  try {
    validateCommandId(command);
    const prior = state.receipts[command.commandId];
    if (prior) {
      if (prior.commandFingerprint !== fingerprint(command)) {
        return { ok: false, state, error: { code: 'COMMAND_ID_CONFLICT', message: 'commandId was used for different command content' } };
      }
      return { ok: true, state, receipt: prior };
    }
    const expected = expectedRevision ?? command.expectedRevision;
    if (expected !== undefined) {
      if (!Number.isSafeInteger(expected) || expected < 0) {
        return { ok: false, state, error: { code: 'INVALID_REVISION', message: 'expectedRevision must be a non-negative integer' } };
      }
      if (expected !== state.revision) {
        return { ok: false, state, error: { code: 'STALE_REVISION', message: `Expected revision ${expected}, current is ${state.revision}` } };
      }
    }
    if (state.ended) return { ok: false, state, error: { code: 'GAME_OVER', message: 'Game has ended' } };

    const draft = structuredClone(state);
    const events: MultiEngineEvent[] = [];
    switch (command.type) {
      case 'BuyAsset':
      case 'SellAsset': {
        requirePositiveSafeInteger(command.qty, 'qty', 'INVALID_QUANTITY');
        const asset = scenarioAsset(draft.scenario, command.assetId);
        if (command.qty > draft.scenario.limits.maxOrderQty) {
          throw new RuleError('ORDER_LIMIT', 'Order quantity exceeds maxOrderQty');
        }
        if (asset && command.type === 'SellAsset' && draft.positions[asset.id]!.qty < command.qty) {
          throw new RuleError('INSUFFICIENT_POSITION', `Cannot sell ${command.qty} shares with only ${draft.positions[asset.id]!.qty}`);
        }
        const trade = executeAssetOrder(draft, command.assetId, command.type === 'BuyAsset' ? 'buy' : 'sell', command.qty);
        if (trade.event) events.push(trade.event);
        if (trade.filledQty <= 0) throw new RuleError('NO_LIQUIDITY', 'Order received no fill');
        break;
      }
      case 'AdvanceMonth': {
        if (draft.turnIndex >= draft.scenario.turns) throw new RuleError('GAME_OVER', 'No turns remain');
        const closingTurn = draft.turnIndex;
        for (const asset of draft.scenario.assets) {
          const currentReference = currentReferencePrice(draft, asset.id);
          const newReference = asset.referenceClosesYen[closingTurn]!;
          const event = refreshAssetMarketAtClose(draft, asset.id, closingTurn, currentReference, newReference);
          events.push(event);
        }
        draft.turnIndex = closingTurn + 1;
        if (draft.turnIndex >= draft.scenario.turns) {
          draft.ended = true;
          draft.endReason = 'HORIZON';
        }
        const report = buildReport(draft, closingTurn, [...events]);
        const closedEvent: MultiEngineEvent = {
          type: 'MonthClosed',
          turnIndex: closingTurn,
          details: {
            turnIndex: closingTurn,
            monthLabel: report.monthLabel,
            actId: report.actId,
            closedPriceCount: Object.keys(report.closingPricesYen).length,
            stockIndexPoints: report.stockIndexPoints,
            ended: draft.ended,
            endReason: draft.endReason,
          },
        };
        events.push(closedEvent);
        report.events.push(closedEvent);
        draft.reports.push(report);
        break;
      }
    }
    draft.revision = state.revision + 1;
    const receipt: MultiCommandReceipt = {
      commandId: command.commandId,
      commandType: command.type,
      commandFingerprint: fingerprint(command),
      revision: draft.revision,
      summary: receiptSummary(events, command, draft),
      events,
    };
    draft.receipts[command.commandId] = receipt;
    draft.journal.push(...events);
    validateState(draft);
    return { ok: true, state: draft, receipt };
  } catch (error) {
    if (error instanceof RuleError) return { ok: false, state, error: { code: error.code, message: error.message } };
    throw error;
  }
}

export function getView(state: MultiGameState): MultiGameView {
  validateState(state);
  const displayTurn = state.ended ? state.scenario.turns - 1 : Math.min(state.turnIndex, state.scenario.turns - 1);
  const markets = state.scenario.assets.map((asset) => {
    const market = state.markets[asset.id]!;
    const reference = currentReferencePrice(state, asset.id);
    const liquidity = assetLadderTotals(state, asset.id);
    return {
      assetId: asset.id,
      ticker: asset.ticker,
      name: asset.name,
      priceYen: market.priceYen,
      referencePriceYen: reference,
      premiumToReferenceBp: priceDeviationBp(market.priceYen, reference),
      volatilityBp: market.volatilityBp,
      concentrationBp: assetConcentrationBp(state, asset.id),
      bidLiquidityQty: liquidity.bidQty,
      askLiquidityQty: liquidity.askQty,
    };
  });
  const positions = state.scenario.assets.map((asset) => {
    const position = state.positions[asset.id]!;
    const price = state.markets[asset.id]!.priceYen;
    const value = safeMul(position.qty, price, 'position view value');
    return {
      assetId: asset.id,
      ticker: asset.ticker,
      name: asset.name,
      qty: position.qty,
      costYen: position.costYen,
      priceYen: price,
      marketValueYen: value,
      unrealizedPnlYen: value - position.costYen,
    };
  });
  return {
    schemaVersion: 2,
    scenarioId: state.scenarioId,
    rulesVersion: state.rulesVersion,
    revision: state.revision,
    turnIndex: state.turnIndex,
    totalTurns: state.scenario.turns,
    monthLabel: monthLabelForTurn(state.scenario, displayTurn),
    act: currentActForState(state),
    ended: state.ended,
    endReason: state.endReason,
    cashYen: state.cashYen,
    positions,
    markets,
    netWorthYen: netWorthYen(state),
    stockIndexPoints: computeStockIndex(state, false),
    referenceStockIndexPoints: computeStockIndex(state, true),
    currentPolicy: state.ended ? null : state.scenario.policyByTurn[Math.min(state.turnIndex, state.scenario.turns - 1)] ?? null,
  };
}

export function serializeState(state: MultiGameState): string {
  validateState(state);
  return JSON.stringify(state);
}

export function deserializeState(serialized: string): MultiGameState {
  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized);
  } catch {
    throw new RuleError('INVALID_SAVE', 'Save is not valid JSON');
  }
  if (!isRecord(parsed) || parsed.schemaVersion !== 2) {
    throw new RuleError('INVALID_SAVE', 'Unsupported multi-asset save schema');
  }
  try {
    validateState(parsed as unknown as MultiGameState);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new RuleError('INVALID_SAVE', `Invalid multi-asset save: ${message}`);
  }
  return parsed as unknown as MultiGameState;
}
