import { cloneConfig, validateConfig } from './config';
import {
  availableBorrowingYen,
  netWorthYen,
  originateLoan,
  poolCapacityYen,
  repayContract,
  stockMarketValueYen,
  totalPoolDebt,
  totalUnpaidInterest,
} from './credit';
import { InvariantError, RuleError } from './errors';
import {
  capPriceForReference,
  currentReferencePrice,
  executeLadderTrade,
  externalInventoryTotal,
  openInitialMarketStep,
  playerConcentrationBp,
  riskAverseMetrics,
} from './market';
import {
  assertNonNegativeSafeInteger,
  assertSafeInteger,
  requirePositiveSafeInteger,
  safeAdd,
} from './math';
import { monthLabelFor, settleMonthInDraft } from './settlement';
import type {
  Command,
  CommandReceipt,
  DispatchResult,
  EngineEvent,
  GameState,
  GameView,
  Phase1Config,
} from './types';

const POOL_IDS = ['core', 'trend', 'value', 'riskAverse', 'backstop'] as const;

function commandFingerprint(command: Command): string {
  switch (command.type) {
    case 'BuyStock':
    case 'SellStock':
      return JSON.stringify({ type: command.type, qty: command.qty });
    case 'Borrow':
      return JSON.stringify({ type: command.type, amountYen: command.amountYen });
    case 'Repay':
      return JSON.stringify({ type: command.type, contractId: command.contractId, amountYen: command.amountYen });
    case 'AdvanceMonth':
      return JSON.stringify({ type: command.type });
  }
}

function validateCommandId(command: Command): void {
  if (typeof command.commandId !== 'string' || command.commandId.trim() === '' || command.commandId.length > 200) {
    throw new RuleError('INVALID_COMMAND_ID', 'commandId must be a non-empty string of at most 200 characters');
  }
}

export function createGame(inputConfig: Phase1Config): GameState {
  validateConfig(inputConfig);
  const config = cloneConfig(inputConfig);
  const firstReference = config.asset.referencePrices[0];
  if (firstReference === undefined) throw new InvariantError('reference path is empty');
  const state: GameState = {
    schemaVersion: 1,
    config,
    revision: 0,
    monthIndex: 0,
    ended: false,
    endReason: 'NONE',
    cashYen: config.initialCashYen,
    position: { qty: 0, costYen: 0 },
    market: {
      priceYen: firstReference,
      volatilityBp: config.market.initialVolatilityBp,
      inventories: {
        core: config.market.core.initialInventoryQty,
        trend: config.market.trend.initialInventoryQty,
        value: config.market.value.initialInventoryQty,
        riskAverse: config.market.riskAverse.initialInventoryQty,
        backstop: 0,
      },
      ladder: [],
      nextLadderOrderId: 1,
    },
    contracts: [],
    nextContractNumber: 1,
    forcedSaleCount: 0,
    journal: [],
    monthReports: [],
    receipts: {},
  };
  openInitialMarketStep(state, firstReference);
  validateState(state);
  return state;
}

function applyBuy(state: GameState, qty: number, events: EngineEvent[]): void {
  requirePositiveSafeInteger(qty, 'qty', 'INVALID_QUANTITY');
  if (qty > state.config.limits.maxOrderQty) {
    throw new RuleError('ORDER_LIMIT', `Order quantity exceeds maxOrderQty ${state.config.limits.maxOrderQty}`);
  }
  const trade = executeLadderTrade(state, { side: 'buy', qty, mode: 'normal' });
  if (trade.tradeEvent) events.push(trade.tradeEvent);
  if (trade.filledQty <= 0) {
    throw new RuleError('NO_LIQUIDITY', 'The buy order received no fill');
  }
}

function applySell(state: GameState, qty: number, events: EngineEvent[]): void {
  requirePositiveSafeInteger(qty, 'qty', 'INVALID_QUANTITY');
  if (qty > state.config.limits.maxOrderQty) {
    throw new RuleError('ORDER_LIMIT', `Order quantity exceeds maxOrderQty ${state.config.limits.maxOrderQty}`);
  }
  if (qty > state.position.qty) {
    throw new RuleError('INSUFFICIENT_POSITION', `Cannot sell ${qty} shares with only ${state.position.qty} owned`);
  }
  const trade = executeLadderTrade(state, { side: 'sell', qty, mode: 'normal' });
  if (trade.tradeEvent) events.push(trade.tradeEvent);
  if (trade.filledQty <= 0) {
    throw new RuleError('NO_LIQUIDITY', 'The sell order received no fill');
  }
  // A voluntary sale must still leave the shared pool within its secured
  // capacity after the sale's own price impact. Otherwise the player must
  // repay first; only the monthly workout may force-sell through a shortfall.
  if (totalPoolDebt(state) > poolCapacityYen(state)) {
    throw new RuleError(
      'COLLATERAL_SHORTFALL',
      'This sale would leave pool debt above pool capacity; repay debt before selling',
    );
  }
}

const COMMAND_TYPES: ReadonlySet<string> = new Set(['BuyStock', 'SellStock', 'Borrow', 'Repay', 'AdvanceMonth']);
const CONTRACT_STATUSES: ReadonlySet<string> = new Set(['active', 'delinquent', 'defaulted', 'closed']);
const END_REASONS: ReadonlySet<string> = new Set(['NONE', 'HORIZON', 'DEFAULT', 'BANKRUPTCY']);
const CONTRACT_ID_PATTERN = /^L-(\d{6,})$/;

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

function assertPositiveInteger(value: unknown, label: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new InvariantError(`${label} must be a positive safe integer`);
  }
}

function assertEventValueRecord(value: unknown, label: string): asserts value is Record<string, string | number | boolean | null> {
  if (!isRecord(value)) throw new InvariantError(`${label} must be an object`);
  for (const [key, item] of Object.entries(value)) {
    if (!isEventValue(item)) throw new InvariantError(`${label}.${key} is not a valid event value`);
  }
}

function assertEngineEvent(value: unknown, label: string): asserts value is EngineEvent {
  if (!isRecord(value)) throw new InvariantError(`${label} must be an object`);
  if (typeof value.type !== 'string' || value.type.trim() === '') {
    throw new InvariantError(`${label}.type must be a non-empty string`);
  }
  if (!Number.isSafeInteger(value.monthIndex) || (value.monthIndex as number) < 0) {
    throw new InvariantError(`${label}.monthIndex must be a non-negative safe integer`);
  }
  assertEventValueRecord(value.details, `${label}.details`);
}

function assertEngineEventArray(value: unknown, label: string): asserts value is EngineEvent[] {
  if (!Array.isArray(value)) throw new InvariantError(`${label} must be an array`);
  value.forEach((event, index) => assertEngineEvent(event, `${label}[${index}]`));
}

function validateStateShape(value: unknown): asserts value is GameState {
  if (!isRecord(value)) throw new InvariantError('state must be an object');
  if (!isRecord(value.config)) throw new InvariantError('state.config must be an object');
  if (!isRecord(value.position)) throw new InvariantError('state.position must be an object');
  if (!isRecord(value.market)) throw new InvariantError('state.market must be an object');
  if (!isRecord(value.market.inventories)) throw new InvariantError('state.market.inventories must be an object');
  if (!Array.isArray(value.contracts)) throw new InvariantError('state.contracts must be an array');
  if (!Array.isArray(value.journal)) throw new InvariantError('state.journal must be an array');
  if (!Array.isArray(value.monthReports)) throw new InvariantError('state.monthReports must be an array');
  if (!isRecord(value.receipts)) throw new InvariantError('state.receipts must be an object');
  if (typeof value.schemaVersion !== 'number') throw new InvariantError('state.schemaVersion must be present');
  if (typeof value.ended !== 'boolean') throw new InvariantError('state.ended must be boolean');
  if (typeof value.endReason !== 'string' || !END_REASONS.has(value.endReason)) {
    throw new InvariantError('state.endReason is invalid');
  }
}

function assertStateObjectTypes(state: GameState): void {
  assertSafeInteger(state.revision, 'revision');
  assertSafeInteger(state.monthIndex, 'monthIndex');
  assertSafeInteger(state.nextContractNumber, 'nextContractNumber');
  assertSafeInteger(state.forcedSaleCount, 'forcedSaleCount');
  assertNonNegativeSafeInteger(state.cashYen, 'cashYen');
  assertNonNegativeSafeInteger(state.position.qty, 'position.qty');
  assertNonNegativeSafeInteger(state.position.costYen, 'position.costYen');
  assertSafeInteger(state.market.priceYen, 'market.priceYen');
  assertNonNegativeSafeInteger(state.market.volatilityBp, 'market.volatilityBp');
}

function assertContractSequence(state: GameState): void {
  assertPositiveInteger(state.nextContractNumber, 'nextContractNumber');
  let maximumSequence = 0;
  const ids = new Set<string>();
  for (const contract of state.contracts) {
    const id = contract.terms.contractId;
    const match = CONTRACT_ID_PATTERN.exec(id);
    if (!match) throw new InvariantError(`contractId has an invalid format: ${id}`);
    const digits = match[1]!;
    const sequence = Number(digits);
    if (!Number.isSafeInteger(sequence) || sequence <= 0) {
      throw new InvariantError(`contractId sequence is invalid: ${id}`);
    }
    if (String(sequence).padStart(6, '0') !== digits) {
      throw new InvariantError(`contractId is not in canonical sequence form: ${id}`);
    }
    if (ids.has(id)) throw new InvariantError(`duplicate contract ${id}`);
    ids.add(id);
    maximumSequence = Math.max(maximumSequence, sequence);
  }
  if (state.nextContractNumber !== maximumSequence + 1) {
    throw new InvariantError(
      `nextContractNumber ${state.nextContractNumber} must be one greater than the highest contract sequence ${maximumSequence}`,
    );
  }
  const nextId = `L-${String(state.nextContractNumber).padStart(6, '0')}`;
  if (ids.has(nextId)) throw new InvariantError(`next contract id ${nextId} already exists`);
}

function assertCommandFingerprint(receipt: Record<string, unknown>, commandType: string, label: string): void {
  if (typeof receipt.commandFingerprint !== 'string' || receipt.commandFingerprint.trim() === '') {
    throw new InvariantError(`${label}.commandFingerprint must be a non-empty string`);
  }
  let fingerprint: unknown;
  try {
    fingerprint = JSON.parse(receipt.commandFingerprint);
  } catch {
    throw new InvariantError(`${label}.commandFingerprint must be valid JSON`);
  }
  if (!isRecord(fingerprint) || fingerprint.type !== commandType) {
    throw new InvariantError(`${label}.commandFingerprint does not match commandType`);
  }
  const keys = Object.keys(fingerprint).sort();
  const requireKeys = (expected: string[]): void => {
    if (keys.join(',') !== expected.join(',')) {
      throw new InvariantError(`${label}.commandFingerprint has unexpected fields`);
    }
  };
  switch (commandType) {
    case 'BuyStock':
    case 'SellStock':
      requireKeys(['qty', 'type']);
      assertPositiveInteger(fingerprint.qty, `${label}.commandFingerprint.qty`);
      break;
    case 'Borrow':
      requireKeys(['amountYen', 'type']);
      assertPositiveInteger(fingerprint.amountYen, `${label}.commandFingerprint.amountYen`);
      break;
    case 'Repay':
      requireKeys(['amountYen', 'contractId', 'type']);
      if (typeof fingerprint.contractId !== 'string' || fingerprint.contractId.trim() === '') {
        throw new InvariantError(`${label}.commandFingerprint.contractId must be a non-empty string`);
      }
      assertPositiveInteger(fingerprint.amountYen, `${label}.commandFingerprint.amountYen`);
      break;
    default:
      requireKeys(['type']);
      break;
  }
}

function assertReceipts(state: GameState): void {
  if (!isRecord(state.receipts)) throw new InvariantError('receipts must be a plain object');
  const entries = Object.entries(state.receipts);
  if (entries.length !== state.revision) {
    throw new InvariantError(`receipts count ${entries.length} must equal revision ${state.revision}`);
  }
  for (const [key, raw] of entries) {
    if (!isRecord(raw)) throw new InvariantError(`receipts.${key} must be an object`);
    if (typeof raw.commandId !== 'string' || raw.commandId !== key) {
      throw new InvariantError(`receipts.${key}.commandId must match its key`);
    }
    if (key.trim() === '' || key.length > 200) throw new InvariantError(`receipts key ${key} is invalid`);
    if (typeof raw.commandType !== 'string' || !COMMAND_TYPES.has(raw.commandType)) {
      throw new InvariantError(`receipts.${key}.commandType is invalid`);
    }
    assertCommandFingerprint(raw, raw.commandType, `receipts.${key}`);
    assertSafeInteger(raw.revision, `receipts.${key}.revision`);
    if ((raw.revision as number) < 0 || (raw.revision as number) > state.revision) {
      throw new InvariantError(`receipts.${key}.revision is outside the state revision`);
    }
    assertEventValueRecord(raw.summary, `receipts.${key}.summary`);
    assertEngineEventArray(raw.events, `receipts.${key}.events`);
  }
}

function assertMonthReports(state: GameState): void {
  if (!Array.isArray(state.monthReports)) throw new InvariantError('monthReports must be an array');
  if (state.monthReports.length !== state.monthIndex) {
    throw new InvariantError('monthReports length must equal monthIndex');
  }
  const knownContractIds = new Set(state.contracts.map((contract) => contract.terms.contractId));
  state.monthReports.forEach((raw, index) => {
    const label = `monthReports[${index}]`;
    if (!isRecord(raw)) throw new InvariantError(`${label} must be an object`);
    if (raw.monthIndex !== index) throw new InvariantError(`${label}.monthIndex must equal its array index`);
    if (typeof raw.monthLabel !== 'string' || raw.monthLabel !== monthLabelFor(state.config, index)) {
      throw new InvariantError(`${label}.monthLabel is invalid`);
    }
    assertPositiveInteger(raw.referencePriceYen, `${label}.referencePriceYen`);
    assertPositiveInteger(raw.previousPriceYen, `${label}.previousPriceYen`);
    assertPositiveInteger(raw.closingPriceYen, `${label}.closingPriceYen`);
    for (const key of [
      'cashYen', 'positionQty', 'positionCostYen', 'poolDebtYen', 'poolCapacityYen',
      'availableBorrowingYen', 'forcedSalesThisMonth',
    ] as const) {
      assertNonNegativeSafeInteger(raw[key], `${label}.${key}`);
    }
    assertSafeInteger(raw.netWorthYen, `${label}.netWorthYen`);
    if (!Array.isArray(raw.contracts)) throw new InvariantError(`${label}.contracts must be an array`);
    const seenContracts = new Set<string>();
    raw.contracts.forEach((snapshot, contractIndex) => {
      const contractLabel = `${label}.contracts[${contractIndex}]`;
      if (!isRecord(snapshot)) throw new InvariantError(`${contractLabel} must be an object`);
      if (typeof snapshot.contractId !== 'string' || !knownContractIds.has(snapshot.contractId)) {
        throw new InvariantError(`${contractLabel}.contractId is unknown`);
      }
      if (seenContracts.has(snapshot.contractId)) throw new InvariantError(`${label} has duplicate contract snapshots`);
      seenContracts.add(snapshot.contractId);
      assertNonNegativeSafeInteger(snapshot.principalYen, `${contractLabel}.principalYen`);
      assertNonNegativeSafeInteger(snapshot.unpaidInterestYen, `${contractLabel}.unpaidInterestYen`);
      if (typeof snapshot.status !== 'string' || !CONTRACT_STATUSES.has(snapshot.status)) {
        throw new InvariantError(`${contractLabel}.status is invalid`);
      }
    });
    assertEngineEventArray(raw.events, `${label}.events`);
  });
}

function validateStateBasics(state: GameState): void {
  if (state.schemaVersion !== 1) throw new InvariantError('unsupported state schema');
  assertSafeInteger(state.revision, 'revision');
  if (state.revision < 0) throw new InvariantError('revision must be non-negative');
  assertSafeInteger(state.monthIndex, 'monthIndex');
  if (state.monthIndex < 0) throw new InvariantError('monthIndex must be non-negative');
  if (typeof state.ended !== 'boolean') throw new InvariantError('ended must be boolean');
  if (state.ended === (state.endReason === 'NONE')) {
    throw new InvariantError('ended/endReason are inconsistent');
  }
  if (state.monthReports.length !== state.monthIndex) {
    throw new InvariantError('monthReports length must equal monthIndex');
  }
  assertNonNegativeSafeInteger(state.cashYen, 'cashYen');
  if (state.cashYen > state.config.limits.maxMoneyYen) throw new InvariantError('cash exceeds technical money limit');
  assertNonNegativeSafeInteger(state.position.qty, 'position.qty');
  assertNonNegativeSafeInteger(state.position.costYen, 'position.costYen');
  if (state.position.qty > state.config.limits.maxQuantity) throw new InvariantError('position exceeds quantity limit');
  if (state.position.qty === 0 && state.position.costYen !== 0) {
    throw new InvariantError('zero position must have zero cost basis');
  }
  if (state.position.costYen > state.config.limits.maxMoneyYen) throw new InvariantError('cost basis exceeds money limit');
  assertSafeInteger(state.market.priceYen, 'market.priceYen');
  if (state.market.priceYen < state.config.asset.tickSizeYen) throw new InvariantError('market price below tick');
  const currentReference = currentReferencePrice(state);
  const cap = capPriceForReference(state.config, currentReference);
  if (state.market.priceYen > cap) throw new InvariantError('market price exceeds the backstop cap');
  assertNonNegativeSafeInteger(state.market.volatilityBp, 'market.volatilityBp');
  if (state.market.volatilityBp > state.config.market.maxVolatilityBp) {
    throw new InvariantError('volatility exceeds configured maximum');
  }
  for (const id of POOL_IDS) {
    assertSafeInteger(state.market.inventories[id], `inventory ${id}`);
  }
  if (!Array.isArray(state.market.ladder)) throw new InvariantError('market ladder is not an array');
  if (!Number.isSafeInteger(state.market.nextLadderOrderId) || state.market.nextLadderOrderId < 1) {
    throw new InvariantError('nextLadderOrderId is invalid');
  }
  const ladderIds = new Set<number>();
  for (const order of state.market.ladder) {
    if (!Number.isSafeInteger(order.id) || order.id <= 0 || order.id >= state.market.nextLadderOrderId) {
      throw new InvariantError('ladder order id is invalid');
    }
    if (ladderIds.has(order.id)) throw new InvariantError('duplicate ladder order id');
    ladderIds.add(order.id);
    if (order.side !== 'buy' && order.side !== 'sell') throw new InvariantError('invalid ladder side');
    if (!POOL_IDS.includes(order.poolId)) throw new InvariantError('invalid ladder pool');
    if (order.side === 'buy' && (order.poolId === 'backstop' || order.poolId === 'trend' || order.poolId === 'value')) {
      throw new InvariantError('unsupported bid pool');
    }
    if (order.side === 'sell' && (order.poolId === 'trend' || order.poolId === 'value')) {
      throw new InvariantError('unsupported ask pool');
    }
    assertNonNegativeSafeInteger(order.priceYen, 'ladder price');
    if (order.priceYen < 1 || order.priceYen > cap) throw new InvariantError('ladder price outside the market range');
    assertNonNegativeSafeInteger(order.remainingQty, 'ladder remaining quantity');
    if (order.remainingQty <= 0) throw new InvariantError('ladder contains a zero/negative order');
  }
  const totalInventories = externalInventoryTotal(state);
  if (safeAdd(totalInventories, state.position.qty, 'share conservation') !== state.config.asset.totalFloatQty) {
    throw new InvariantError('external pool inventories plus player position must conserve totalFloatQty');
  }
  if (state.forcedSaleCount < 0) throw new InvariantError('forcedSaleCount must be non-negative');
  assertSafeInteger(state.forcedSaleCount, 'forcedSaleCount');
}

function validateContracts(state: GameState): void {
  const seen = new Set<string>();
  for (const contract of state.contracts) {
    if (!isRecord(contract) || !isRecord(contract.terms) || !isRecord(contract.balance)) {
      throw new InvariantError('contract must contain object terms and balance');
    }
    const t = contract.terms;
    const b = contract.balance;
    if (seen.has(t.contractId)) throw new InvariantError(`duplicate contract ${t.contractId}`);
    seen.add(t.contractId);
    if (t.contractId.trim() === '') throw new InvariantError('contractId is empty');
    if (t.productId !== state.config.loan.productId) throw new InvariantError('contract product does not match product definition');
    if (t.poolId !== state.config.loan.poolId) throw new InvariantError('contract pool does not match pool definition');
    if (t.annualRateBp !== state.config.loan.annualRateBp) throw new InvariantError('contract rate does not match frozen product terms');
    if (t.termMonths !== state.config.loan.termMonths) throw new InvariantError('contract term does not match frozen product terms');
    assertNonNegativeSafeInteger(t.originalPrincipalYen, 'original principal');
    if (t.originalPrincipalYen <= 0) throw new InvariantError('original principal must be positive');
    assertNonNegativeSafeInteger(t.openedMonthIndex, 'opened month');
    if (t.maturityMonthIndex !== t.openedMonthIndex + t.termMonths) {
      throw new InvariantError('maturity month does not equal opened month + term');
    }
    assertNonNegativeSafeInteger(b.principalYen, 'principal');
    assertNonNegativeSafeInteger(b.unpaidInterestYen, 'unpaid interest');
    if (b.principalYen > t.originalPrincipalYen) throw new InvariantError('principal exceeds original principal');
    if (!CONTRACT_STATUSES.has(b.status)) throw new InvariantError(`contract ${t.contractId} has invalid status`);
    if (b.status === 'closed' && (b.principalYen !== 0 || b.unpaidInterestYen !== 0)) {
      throw new InvariantError('closed contract has outstanding balance');
    }
    if (b.status === 'defaulted' && b.principalYen === 0 && b.unpaidInterestYen === 0) {
      throw new InvariantError('defaulted contract has no outstanding balance');
    }
    if (!state.ended && b.status === 'defaulted') throw new InvariantError('defaulted contract in a live game');
  }
}

export function validateState(state: GameState): void {
  validateStateShape(state);
  try {
    validateConfig(state.config);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new InvariantError(`invalid state config: ${message}`);
  }
  assertStateObjectTypes(state);
  validateStateBasics(state);
  validateContracts(state);
  assertContractSequence(state);
  assertEngineEventArray(state.journal, 'journal');
  assertReceipts(state);
  assertMonthReports(state);

  const debt = totalPoolDebt(state);
  const capacity = poolCapacityYen(state);
  assertNonNegativeSafeInteger(debt, 'pool debt');
  assertNonNegativeSafeInteger(capacity, 'pool capacity');
  const mayBeUncollateralized = state.ended && (state.endReason === 'DEFAULT' || state.endReason === 'BANKRUPTCY');
  if (!mayBeUncollateralized && debt > capacity) {
    throw new InvariantError(`pool debt ${debt} exceeds capacity ${capacity} outside a terminal default`);
  }
}

function pushReceipt(
  state: GameState,
  command: Command,
  summary: Record<string, string | number | boolean | null>,
  events: EngineEvent[],
): CommandReceipt {
  const receipt: CommandReceipt = {
    commandId: command.commandId,
    commandType: command.type,
    commandFingerprint: commandFingerprint(command),
    revision: state.revision,
    summary,
    events,
  };
  state.receipts[command.commandId] = receipt;
  return receipt;
}

/**
 * The single public command entry. A command either produces a wholly new,
 * validated state and a receipt, or leaves the input state untouched. The input
 * state is never mutated; expected rule failures are returned, not thrown.
 */
export function dispatch(
  state: GameState,
  command: Command,
  expectedRevision?: number,
): DispatchResult {
  try {
    validateCommandId(command);
    const fingerprint = commandFingerprint(command);
    const prior = state.receipts[command.commandId];
    if (prior) {
      if (prior.commandFingerprint !== fingerprint) {
        return {
          ok: false,
          state,
          error: { code: 'COMMAND_ID_CONFLICT', message: 'This commandId was already used for a different command' },
        };
      }
      return { ok: true, state, receipt: prior };
    }
    const expected = expectedRevision ?? command.expectedRevision;
    if (expected !== undefined) {
      if (typeof expected !== 'number' || !Number.isSafeInteger(expected) || expected < 0) {
        return { ok: false, state, error: { code: 'INVALID_REVISION', message: 'expectedRevision must be a non-negative integer' } };
      }
      if (expected !== state.revision) {
        return {
          ok: false,
          state,
          error: { code: 'STALE_REVISION', message: `Expected revision ${expected}, current revision is ${state.revision}` },
        };
      }
    }
    if (state.ended) {
      return { ok: false, state, error: { code: 'GAME_OVER', message: `Game has ended: ${state.endReason}` } };
    }

    const draft = structuredClone(state);
    const events: EngineEvent[] = [];
    let summary: Record<string, string | number | boolean | null>;

    switch (command.type) {
      case 'BuyStock': {
        applyBuy(draft, command.qty, events);
        const trade = events.find((e) => e.type === 'TradeFilled');
        summary = {
          qtyRequested: command.qty,
          qtyFilled: Number(trade?.details.qty ?? 0),
          priceYen: draft.market.priceYen,
          cashYen: draft.cashYen,
          positionQty: draft.position.qty,
        };
        break;
      }
      case 'SellStock': {
        applySell(draft, command.qty, events);
        const trade = events.find((e) => e.type === 'TradeFilled');
        summary = {
          qtyRequested: command.qty,
          qtyFilled: Number(trade?.details.qty ?? 0),
          priceYen: draft.market.priceYen,
          cashYen: draft.cashYen,
          positionQty: draft.position.qty,
        };
        break;
      }
      case 'Borrow': {
        if (command.amountYen > state.config.limits.maxMoneyYen) {
          throw new RuleError('MONEY_LIMIT', 'Loan amount exceeds technical money limit');
        }
        const loan = originateLoan(draft, command.amountYen);
        events.push(loan.event);
        summary = {
          contractId: loan.contract.terms.contractId,
          amountYen: command.amountYen,
          cashYen: draft.cashYen,
          poolDebtYen: totalPoolDebt(draft),
          poolCapacityYen: poolCapacityYen(draft),
          availableBorrowingYen: availableBorrowingYen(draft),
        };
        break;
      }
      case 'Repay': {
        const repayment = repayContract(draft, command.contractId, command.amountYen);
        events.push(repayment.event);
        summary = {
          contractId: command.contractId,
          amountYen: command.amountYen,
          interestPaidYen: repayment.interestPaidYen,
          principalPaidYen: repayment.principalPaidYen,
          cashYen: draft.cashYen,
          poolDebtYen: totalPoolDebt(draft),
        };
        break;
      }
      case 'AdvanceMonth': {
        const close = settleMonthInDraft(draft);
        events.push(...close.events);
        const report = close.report;
        summary = {
          monthIndex: report.monthIndex,
          monthLabel: report.monthLabel,
          referencePriceYen: report.referencePriceYen,
          closingPriceYen: report.closingPriceYen,
          forcedSalesThisMonth: report.forcedSalesThisMonth,
          cashYen: report.cashYen,
          netWorthYen: report.netWorthYen,
          ended: draft.ended,
          endReason: draft.endReason,
        };
        break;
      }
    }

    draft.revision = state.revision + 1;
    const receipt = pushReceipt(draft, command, summary, events);
    draft.journal.push(...events);
    validateState(draft);
    return { ok: true, state: draft, receipt };
  } catch (error) {
    if (error instanceof RuleError) {
      return { ok: false, state, error: { code: error.code, message: error.message } };
    }
    throw error;
  }
}

export function getView(state: GameState): GameView {
  const report = state.monthReports[state.monthReports.length - 1];
  const endedLabel = state.ended && report ? report.monthLabel : undefined;
  const ref = currentReferencePrice(state);
  const marketValue = stockMarketValueYen(state);
  const debt = totalPoolDebt(state);
  const capacity = poolCapacityYen(state);
  const metrics = riskAverseMetrics(state);
  return {
    monthIndex: state.monthIndex,
    monthLabel: endedLabel ?? monthLabelFor(state.config, state.monthIndex),
    ended: state.ended,
    endReason: state.endReason,
    referencePriceYen: ref,
    priceYen: state.market.priceYen,
    capPriceYen: capPriceForReference(state.config, ref),
    cashYen: state.cashYen,
    positionQty: state.position.qty,
    positionCostYen: state.position.costYen,
    marketValueYen: marketValue,
    poolDebtYen: debt,
    poolCapacityYen: capacity,
    availableBorrowingYen: Math.max(0, capacity - debt),
    netWorthYen: netWorthYen(state),
    unpaidInterestYen: totalUnpaidInterest(state),
    forcedSaleCount: state.forcedSaleCount,
    concentrationBp: playerConcentrationBp(state),
    volatilityBp: state.market.volatilityBp,
    riskAverse: {
      halfSpreadBp: metrics.halfSpreadBp,
      bidDepthFactorBp: metrics.bidDepthFactorBp,
      effectiveBidDepthShares: metrics.effectiveBidDepthShares,
    },
    contracts: state.contracts.map((c) => ({
      contractId: c.terms.contractId,
      productId: c.terms.productId,
      poolId: c.terms.poolId,
      annualRateBp: c.terms.annualRateBp,
      termMonths: c.terms.termMonths,
      maturityMonthIndex: c.terms.maturityMonthIndex,
      principalYen: c.balance.principalYen,
      unpaidInterestYen: c.balance.unpaidInterestYen,
      status: c.balance.status,
    })),
  };
}

export function serializeState(state: GameState): string {
  validateState(state);
  return JSON.stringify(state);
}

export function deserializeState(serialized: string): GameState {
  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized);
  } catch {
    throw new RuleError('INVALID_SAVE', 'Save is not valid JSON');
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    (parsed as { schemaVersion?: unknown }).schemaVersion !== 1
  ) {
    throw new RuleError('INVALID_SAVE', 'Unsupported save schema');
  }
  const state = parsed as GameState;
  try {
    validateState(state);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new RuleError('INVALID_SAVE', `Invalid save state: ${message}`);
  }
  return state;
}
