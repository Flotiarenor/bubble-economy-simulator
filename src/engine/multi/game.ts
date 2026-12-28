import { InvariantError, RuleError } from '../errors';
import {
  assertNonNegativeSafeInteger,
  assertSafeInteger,
  clampInt,
  mulDivFloorUnsigned,
  priceDeviationBp,
  requirePositiveSafeInteger,
  safeAdd,
  safeMul,
} from '../math';
import {
  MULTI_POOL_IDS,
  borrowFromProduct,
  companyMarketCapYen,
  computeNetWorthYen,
  computeReportedNetWorthYen,
  ownSharePriceYen,
  playerOwnShareValueYen,
  poolAvailableYen,
  poolCapacityYen,
  poolIdForCollateral,
  poolSummary,
  productAnnualRateBp,
  productDefinition,
  productShortBp,
  repayContract,
  settleMonthCloseCredit,
  totalDebtYen,
  totalUnpaidInterestYen,
} from './credit';
import {
  externalOwnShares,
  ownShareTradedThisTurn,
  playerStakeBp,
  tradeOwnShares,
  totalOwnCompanyShares,
} from './company';
import {
  applyPendingLandRevaluations,
  buyLandParcel,
  currentLandReferenceValue,
  quoteLandSale,
  refreshLandMarketAtClose,
  sellLandParcel,
  startLandRevaluation,
} from './land';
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
  MultiMonthContractSnapshot,
  MultiMonthLandSnapshot,
  MultiMonthPositionSnapshot,
  MultiMonthReport,
  MultiStockAssetDefinition,
  MultiStockScenario,
  ScenarioActDefinition,
} from './types';

const COMMAND_TYPES: ReadonlySet<string> = new Set([
  'BuyAsset',
  'SellAsset',
  'BuyLand',
  'SellLand',
  'BuyOwnShares',
  'SellOwnShares',
  'RevalueLand',
  'Borrow',
  'Repay',
  'ExecuteService',
  'MarkNewsRead',
  'AdvanceMonth',
]);

const VALID_END_REASONS: ReadonlySet<string> = new Set(['NONE', 'HORIZON', 'DEFAULT', 'BANKRUPTCY']);
const VALID_CONTRACT_STATUSES: ReadonlySet<string> = new Set(['active', 'delinquent', 'defaulted', 'closed']);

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
  const turn = state.ended ? Math.min(state.turnIndex, state.scenario.turns - 1) : Math.min(state.turnIndex, state.scenario.turns - 1);
  return actForTurn(state.scenario, turn);
}

function scenarioAsset(scenario: MultiStockScenario, assetId: string): MultiStockAssetDefinition {
  const asset = scenario.assets.find((item) => item.id === assetId);
  if (!asset) throw new RuleError('UNKNOWN_ASSET', `Unknown asset ${assetId}`);
  return asset;
}

function isAssetListedAt(asset: MultiStockAssetDefinition, turnIndex: number): boolean {
  return turnIndex >= (asset.ipoTurnIndex ?? 0);
}

export function computeStockIndex(state: MultiGameState, useReference = false): number {
  const effectiveTurn = state.ended ? Math.max(0, state.turnIndex - 1) : state.turnIndex;
  let listedWeightTotal = 0;
  let weightedSum = 0;
  for (const asset of state.scenario.assets) {
    if (!isAssetListedAt(asset, effectiveTurn)) continue;
    const price = useReference
      ? currentReferencePrice(state, asset.id)
      : state.markets[asset.id]!.priceYen;
    listedWeightTotal = safeAdd(listedWeightTotal, asset.indexWeightBp, 'listed index weight total');
    weightedSum = safeAdd(
      weightedSum,
      mulDivFloorUnsigned(asset.indexWeightBp, price, asset.initialReferencePriceYen, 'stock index contribution'),
      'stock index',
    );
  }
  if (listedWeightTotal <= 0) return 0;
  if (listedWeightTotal === 10_000) return weightedSum;
  return mulDivFloorUnsigned(weightedSum, 10_000, listedWeightTotal, 'normalized stock index');
}

export function createGame(inputScenario: MultiStockScenario): MultiGameState {
  validateScenario(inputScenario);
  const scenario = structuredClone(inputScenario);
  const positions: MultiGameState['positions'] = {};
  const markets: MultiGameState['markets'] = {};
  const land: MultiGameState['land'] = {};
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
  for (const parcel of scenario.landParcels) {
    land[parcel.id] = {
      owned: false,
      costYen: 0,
      marketValueYen: parcel.initialValueYen,
      reportedValueYen: 0,
      pendingRevaluationValueYen: 0,
      pendingRevaluationEffectiveTurnIndex: -1,
    };
  }
  const state: MultiGameState = {
    schemaVersion: 3,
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
    land,
    company: {
      playerShares: scenario.company.initialPlayerShares,
      lastOwnShareTradeTurnIndex: -1,
    },
    contracts: [],
    nextContractNumber: 1,
    forcedSaleCount: 0,
    acquisitionGauge: scenario.credit.acquisitionGaugeStart,
    readNewsIds: [],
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
    case 'BuyLand':
    case 'SellLand':
    case 'RevalueLand':
      return JSON.stringify({ type: command.type, parcelId: command.parcelId });
    case 'BuyOwnShares':
    case 'SellOwnShares':
      return JSON.stringify({ type: command.type, qty: command.qty });
    case 'Borrow':
      return JSON.stringify({ type: command.type, productId: command.productId, amountYen: command.amountYen });
    case 'Repay':
      return JSON.stringify({ type: command.type, contractId: command.contractId, amountYen: command.amountYen });
    case 'ExecuteService':
      return JSON.stringify({ type: command.type, productId: command.productId, parcelId: command.parcelId });
    case 'MarkNewsRead':
      return JSON.stringify({ type: command.type, newsId: command.newsId });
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
    if (keys.join(',') !== 'assetId,qty,type') throw new InvariantError(`${label}.commandFingerprint has unexpected fields`);
    if (typeof parsed.assetId !== 'string' || parsed.assetId.trim() === '') throw new InvariantError(`${label}.commandFingerprint.assetId is invalid`);
    if (!Number.isSafeInteger(parsed.qty) || (parsed.qty as number) <= 0) throw new InvariantError(`${label}.commandFingerprint.qty is invalid`);
  } else if (commandType === 'BuyLand' || commandType === 'SellLand' || commandType === 'RevalueLand') {
    if (keys.join(',') !== 'parcelId,type') throw new InvariantError(`${label}.commandFingerprint has unexpected fields`);
    if (typeof parsed.parcelId !== 'string' || parsed.parcelId.trim() === '') throw new InvariantError(`${label}.commandFingerprint.parcelId is invalid`);
  } else if (commandType === 'BuyOwnShares' || commandType === 'SellOwnShares') {
    if (keys.join(',') !== 'qty,type') throw new InvariantError(`${label}.commandFingerprint has unexpected fields`);
    if (!Number.isSafeInteger(parsed.qty) || (parsed.qty as number) <= 0) throw new InvariantError(`${label}.commandFingerprint.qty is invalid`);
  } else if (commandType === 'Borrow') {
    if (keys.join(',') !== 'amountYen,productId,type') throw new InvariantError(`${label}.commandFingerprint has unexpected fields`);
  } else if (commandType === 'Repay') {
    if (keys.join(',') !== 'amountYen,contractId,type') throw new InvariantError(`${label}.commandFingerprint has unexpected fields`);
  } else if (commandType === 'ExecuteService') {
    if (keys.join(',') !== 'parcelId,productId,type') throw new InvariantError(`${label}.commandFingerprint has unexpected fields`);
  } else if (commandType === 'MarkNewsRead') {
    if (keys.join(',') !== 'newsId,type') throw new InvariantError(`${label}.commandFingerprint has unexpected fields`);
  } else if (keys.join(',') !== 'type') {
    throw new InvariantError(`${label}.commandFingerprint has unexpected fields`);
  }
}

function validateStateShape(state: unknown): asserts state is MultiGameState {
  if (!isRecord(state)) throw new InvariantError('state must be an object');
  if (!isRecord(state.scenario)) throw new InvariantError('state.scenario must be an object');
  if (!isRecord(state.positions)) throw new InvariantError('state.positions must be an object');
  if (!isRecord(state.markets)) throw new InvariantError('state.markets must be an object');
  if (!isRecord(state.land)) throw new InvariantError('state.land must be an object');
  if (!isRecord(state.company)) throw new InvariantError('state.company must be an object');
  if (!Array.isArray(state.contracts)) throw new InvariantError('state.contracts must be an array');
  if (!Array.isArray(state.readNewsIds)) throw new InvariantError('state.readNewsIds must be an array');
  if (!isRecord(state.receipts)) throw new InvariantError('state.receipts must be an object');
  if (!isRecord(state.rng)) throw new InvariantError('state.rng must be an object');
  if (!Array.isArray(state.journal)) throw new InvariantError('state.journal must be an array');
  if (!Array.isArray(state.reports)) throw new InvariantError('state.reports must be an array');
  if (state.schemaVersion !== 3) throw new InvariantError('unsupported multi-asset state schema');
  if (typeof state.ended !== 'boolean') throw new InvariantError('state.ended must be boolean');
  if (typeof state.endReason !== 'string' || !VALID_END_REASONS.has(state.endReason)) {
    throw new InvariantError('state.endReason is invalid');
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

function validateCompany(state: MultiGameState): void {
  assertNonNegativeSafeInteger(state.company.playerShares, 'company.playerShares');
  if (state.company.playerShares > state.scenario.company.totalShares) {
    throw new InvariantError('company.playerShares exceeds totalShares');
  }
  assertSafeInteger(state.company.lastOwnShareTradeTurnIndex, 'company.lastOwnShareTradeTurnIndex');
  if (
    state.company.lastOwnShareTradeTurnIndex !== -1 &&
    (state.company.lastOwnShareTradeTurnIndex < 0 ||
      state.company.lastOwnShareTradeTurnIndex >= state.scenario.turns ||
      state.company.lastOwnShareTradeTurnIndex > state.turnIndex)
  ) {
    throw new InvariantError('company.lastOwnShareTradeTurnIndex is invalid');
  }
}

function validateLandAndContracts(state: MultiGameState): void {
  const landIds = state.scenario.landParcels.map((parcel) => parcel.id);
  if (Object.keys(state.land).length !== landIds.length) {
    throw new InvariantError('land must contain exactly the scenario parcels');
  }
  for (const parcelDef of state.scenario.landParcels) {
    const parcel = state.land[parcelDef.id];
    if (!parcel || !isRecord(parcel)) throw new InvariantError(`missing land state for ${parcelDef.id}`);
    if (typeof parcel.owned !== 'boolean') throw new InvariantError(`${parcelDef.id}.owned must be boolean`);
    assertNonNegativeSafeInteger(parcel.costYen, `${parcelDef.id}.costYen`);
    assertSafeInteger(parcel.marketValueYen, `${parcelDef.id}.marketValueYen`);
    if (parcel.marketValueYen <= 0) throw new InvariantError(`${parcelDef.id}.marketValueYen must be positive`);
    if (!parcel.owned && parcel.costYen !== 0) throw new InvariantError(`${parcelDef.id} unowned parcel must have zero cost`);
    assertNonNegativeSafeInteger(parcel.reportedValueYen, `${parcelDef.id}.reportedValueYen`);
    if (!parcel.owned && parcel.reportedValueYen !== 0) {
      throw new InvariantError(`${parcelDef.id} unowned parcel must have zero reported value`);
    }
    if (parcel.owned && parcel.reportedValueYen <= 0) {
      throw new InvariantError(`${parcelDef.id} owned parcel must have a positive reported value`);
    }
    assertNonNegativeSafeInteger(parcel.pendingRevaluationValueYen, `${parcelDef.id}.pendingRevaluationValueYen`);
    assertSafeInteger(parcel.pendingRevaluationEffectiveTurnIndex, `${parcelDef.id}.pendingRevaluationEffectiveTurnIndex`);
    if (parcel.pendingRevaluationValueYen === 0) {
      if (parcel.pendingRevaluationEffectiveTurnIndex !== -1) {
        throw new InvariantError(`${parcelDef.id} pending revaluation fields are inconsistent`);
      }
    } else {
      if (!parcel.owned) throw new InvariantError(`${parcelDef.id} unowned parcel cannot have a pending revaluation`);
      if (parcel.pendingRevaluationEffectiveTurnIndex <= state.turnIndex) {
        throw new InvariantError(`${parcelDef.id} pending revaluation should already have been applied`);
      }
    }
  }

  assertSafeInteger(state.nextContractNumber, 'nextContractNumber');
  if (state.nextContractNumber < 1) throw new InvariantError('nextContractNumber must be >= 1');
  assertNonNegativeSafeInteger(state.forcedSaleCount, 'forcedSaleCount');
  assertNonNegativeSafeInteger(state.acquisitionGauge, 'acquisitionGauge');
  if (state.acquisitionGauge > 10_000) throw new InvariantError('acquisitionGauge exceeds 10000');

  const contractIds = new Set<string>();
  const productIds = new Set(state.scenario.bankProducts.map((product) => product.id));
  for (const contract of state.contracts) {
    if (!isRecord(contract) || !isRecord(contract.terms) || !isRecord(contract.balance)) {
      throw new InvariantError('invalid loan contract entry');
    }
    const { terms, balance } = contract;
    if (typeof terms.contractId !== 'string' || terms.contractId.trim() === '') throw new InvariantError('contractId invalid');
    if (contractIds.has(terms.contractId)) throw new InvariantError(`duplicate contractId ${terms.contractId}`);
    contractIds.add(terms.contractId);
    if (typeof terms.productId !== 'string' || !productIds.has(terms.productId)) {
      throw new InvariantError(`unknown contract productId ${String(terms.productId)}`);
    }
    if (!MULTI_POOL_IDS.includes(terms.poolId)) throw new InvariantError('invalid contract poolId');
    if (typeof terms.isShortTerm !== 'boolean') throw new InvariantError('contract isShortTerm must be boolean');
    assertNonNegativeSafeInteger(terms.originalPrincipalYen, 'contract originalPrincipalYen');
    assertNonNegativeSafeInteger(terms.annualRateBp, 'contract annualRateBp');
    assertNonNegativeSafeInteger(terms.termMonths, 'contract termMonths');
    assertNonNegativeSafeInteger(terms.openedTurnIndex, 'contract openedTurnIndex');
    assertNonNegativeSafeInteger(terms.maturityTurnIndex, 'contract maturityTurnIndex');
    assertNonNegativeSafeInteger(balance.principalYen, 'contract principalYen');
    assertNonNegativeSafeInteger(balance.unpaidInterestYen, 'contract unpaidInterestYen');
    if (typeof balance.status !== 'string' || !VALID_CONTRACT_STATUSES.has(balance.status)) {
      throw new InvariantError(`invalid contract status ${String(balance.status)}`);
    }
    if (balance.status === 'closed' && (balance.principalYen !== 0 || balance.unpaidInterestYen !== 0)) {
      throw new InvariantError('closed contract must have zero principal and interest');
    }
  }

  const newsIds = new Set(state.scenario.news.map((item) => item.id));
  for (const id of state.readNewsIds) {
    if (typeof id !== 'string' || !newsIds.has(id)) {
      throw new InvariantError(`unknown readNewsId ${String(id)}`);
    }
  }
}

function validateReports(state: MultiGameState): void {
  if (state.reports.length !== state.turnIndex) throw new InvariantError('reports length must equal turnIndex');
  const assetIds = new Set(state.scenario.assets.map((asset) => asset.id));
  const landIds = new Set(state.scenario.landParcels.map((parcel) => parcel.id));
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
    if (!Array.isArray(raw.land) || raw.land.length !== state.scenario.landParcels.length) {
      throw new InvariantError(`${label}.land must contain exactly the scenario parcels`);
    }
    raw.land.forEach((landSnapshot, landIndex) => {
      const lLabel = `${label}.land[${landIndex}]`;
      if (!isRecord(landSnapshot)) throw new InvariantError(`${lLabel} must be an object`);
      if (typeof landSnapshot.parcelId !== 'string' || !landIds.has(landSnapshot.parcelId)) {
        throw new InvariantError(`${lLabel}.parcelId is unknown`);
      }
      if (typeof landSnapshot.owned !== 'boolean') throw new InvariantError(`${lLabel}.owned must be boolean`);
      assertNonNegativeSafeInteger(landSnapshot.costYen, `${lLabel}.costYen`);
      assertNonNegativeSafeInteger(landSnapshot.marketValueYen, `${lLabel}.marketValueYen`);
      assertNonNegativeSafeInteger(landSnapshot.reportedValueYen, `${lLabel}.reportedValueYen`);
      assertNonNegativeSafeInteger(landSnapshot.pendingRevaluationValueYen, `${lLabel}.pendingRevaluationValueYen`);
      assertSafeInteger(landSnapshot.pendingRevaluationEffectiveTurnIndex, `${lLabel}.pendingRevaluationEffectiveTurnIndex`);
      if (!landSnapshot.owned && (landSnapshot.reportedValueYen !== 0 || landSnapshot.pendingRevaluationValueYen !== 0)) {
        throw new InvariantError(`${lLabel} unowned parcel cannot have reported or pending value`);
      }
      if (landSnapshot.owned && landSnapshot.reportedValueYen <= 0) {
        throw new InvariantError(`${lLabel} owned parcel must have a positive reported value`);
      }
      if (landSnapshot.pendingRevaluationValueYen === 0) {
        if (landSnapshot.pendingRevaluationEffectiveTurnIndex !== -1) {
          throw new InvariantError(`${lLabel} pending revaluation fields are inconsistent`);
        }
      } else if (landSnapshot.pendingRevaluationEffectiveTurnIndex <= index) {
        throw new InvariantError(`${lLabel} pending revaluation should have been applied by this report`);
      }
    });
    if (!isRecord(raw.company)) throw new InvariantError(`${label}.company must be an object`);
    assertNonNegativeSafeInteger(raw.company.totalShares, `${label}.company.totalShares`);
    if (raw.company.totalShares !== state.scenario.company.totalShares) {
      throw new InvariantError(`${label}.company.totalShares does not match the scenario`);
    }
    assertNonNegativeSafeInteger(raw.company.playerShares, `${label}.company.playerShares`);
    assertNonNegativeSafeInteger(raw.company.externalShares, `${label}.company.externalShares`);
    if (raw.company.playerShares + raw.company.externalShares !== raw.company.totalShares) {
      throw new InvariantError(`${label}.company share counts must add up to totalShares`);
    }
    assertNonNegativeSafeInteger(raw.company.playerStakeBp, `${label}.company.playerStakeBp`);
    if (raw.company.playerStakeBp !== mulDivFloorUnsigned(raw.company.playerShares, 10_000, raw.company.totalShares, 'report player stake')) {
      throw new InvariantError(`${label}.company.playerStakeBp is inconsistent`);
    }
    assertSafeInteger(raw.company.reportedNetWorthYen, `${label}.company.reportedNetWorthYen`);
    assertNonNegativeSafeInteger(raw.company.sharePriceYen, `${label}.company.sharePriceYen`);
    assertNonNegativeSafeInteger(raw.company.marketCapYen, `${label}.company.marketCapYen`);
    assertNonNegativeSafeInteger(raw.company.playerStakeValueYen, `${label}.company.playerStakeValueYen`);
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
    if (state.endReason === 'NONE') throw new InvariantError('ended state must have a non-NONE endReason');
    if (state.endReason === 'HORIZON' && state.turnIndex !== state.scenario.turns) {
      throw new InvariantError('HORIZON ended state must be at turns');
    }
  } else if (state.turnIndex >= state.scenario.turns || state.endReason !== 'NONE') {
    throw new InvariantError('live state must be before turns with endReason NONE');
  }
  assertNonNegativeSafeInteger(state.cashYen, 'cashYen');
  if (state.cashYen > state.scenario.limits.maxMoneyYen) throw new InvariantError('cash exceeds technical money limit');
  validatePositionsAndMarkets(state);
  validateCompany(state);
  validateLandAndContracts(state);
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
  switch (command.type) {
    case 'AdvanceMonth': {
      const closed = events.find((event) => event.type === 'MonthClosed');
      return {
        turnIndex: Number(closed?.details.turnIndex ?? state.turnIndex - 1),
        monthLabel: String(closed?.details.monthLabel ?? ''),
        ended: state.ended,
        endReason: state.endReason,
        cashYen: state.cashYen,
        totalDebtYen: totalDebtYen(state),
        forcedSalesThisMonth: Number(closed?.details.forcedSalesThisMonth ?? 0),
      };
    }
    case 'BuyAsset':
    case 'SellAsset': {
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
    case 'BuyLand': {
      return {
        parcelId: command.parcelId,
        owned: state.land[command.parcelId]?.owned ?? false,
        priceYen: state.land[command.parcelId]?.costYen ?? 0,
        cashYen: state.cashYen,
      };
    }
    case 'SellLand':
    case 'ExecuteService': {
      const sold = events.find((event) => event.type === 'LandSold');
      return {
        parcelId: command.parcelId,
        owned: state.land[command.parcelId]?.owned ?? false,
        netProceedsYen: Number(sold?.details.netProceedsYen ?? 0),
        cashYen: state.cashYen,
      };
    }
    case 'BuyOwnShares':
    case 'SellOwnShares': {
      const trade = events.find((event) => event.type === 'OwnSharesTraded');
      return {
        side: command.type === 'BuyOwnShares' ? 'buy' : 'sell',
        qty: command.qty,
        priceYen: Number(trade?.details.priceYen ?? 0),
        grossYen: Number(trade?.details.grossYen ?? 0),
        netCashYen: Number(trade?.details.netCashYen ?? 0),
        playerShares: state.company.playerShares,
        externalShares: externalOwnShares(state),
        sharePriceYen: ownSharePriceYen(state),
        cashYen: state.cashYen,
      };
    }
    case 'RevalueLand': {
      const started = events.find((event) => event.type === 'LandRevaluationStarted');
      return {
        parcelId: command.parcelId,
        lockedValueYen: Number(started?.details.lockedValueYen ?? 0),
        effectiveTurnIndex: Number(started?.details.effectiveTurnIndex ?? -1),
        reportedValueYen: state.land[command.parcelId]?.reportedValueYen ?? 0,
      };
    }
    case 'Borrow': {
      return {
        productId: command.productId,
        amountYen: command.amountYen,
        openedCount: events.filter((event) => event.type === 'LoanOpened').length,
        cashYen: state.cashYen,
        totalDebtYen: totalDebtYen(state),
      };
    }
    case 'Repay': {
      const repaid = events.find((event) => event.type === 'LoanRepaid');
      return {
        contractId: command.contractId,
        amountYen: command.amountYen,
        closed: Boolean(repaid?.details.closed ?? false),
        cashYen: state.cashYen,
        totalDebtYen: totalDebtYen(state),
      };
    }
    case 'MarkNewsRead': {
      return {
        newsId: command.newsId,
        read: state.readNewsIds.includes(command.newsId),
      };
    }
  }
}

function buildReport(
  state: MultiGameState,
  closingTurn: number,
  events: MultiEngineEvent[],
  credit: { dividendIncomeYen: number; rentIncomeYen: number; forcedSalesThisMonth: number },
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
  const land: MultiMonthLandSnapshot[] = state.scenario.landParcels.map((parcelDef) => {
    const parcel = state.land[parcelDef.id]!;
    return {
      parcelId: parcelDef.id,
      owned: parcel.owned,
      costYen: parcel.costYen,
      marketValueYen: parcel.marketValueYen,
      reportedValueYen: parcel.reportedValueYen,
      pendingRevaluationValueYen: parcel.pendingRevaluationValueYen,
      pendingRevaluationEffectiveTurnIndex: parcel.pendingRevaluationEffectiveTurnIndex,
    };
  });
  const sharePriceYen = ownSharePriceYen(state);
  const totalShares = state.scenario.company.totalShares;
  const playerShares = state.company.playerShares;
  const company = {
    totalShares,
    playerShares,
    externalShares: totalShares - playerShares,
    playerStakeBp: playerStakeBp(state),
    reportedNetWorthYen: computeReportedNetWorthYen(state),
    sharePriceYen,
    marketCapYen: companyMarketCapYen(state),
    playerStakeValueYen: playerOwnShareValueYen(state),
  };
  const contracts: MultiMonthContractSnapshot[] = state.contracts.map((contract) => ({
    contractId: contract.terms.contractId,
    productId: contract.terms.productId,
    poolId: contract.terms.poolId,
    isShortTerm: contract.terms.isShortTerm,
    principalYen: contract.balance.principalYen,
    unpaidInterestYen: contract.balance.unpaidInterestYen,
    status: contract.balance.status,
  }));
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
    land,
    company,
    contracts,
    cashYen: state.cashYen,
    totalDebtYen: totalDebtYen(state),
    unpaidInterestYen: totalUnpaidInterestYen(state),
    dividendIncomeYen: credit.dividendIncomeYen,
    rentIncomeYen: credit.rentIncomeYen,
    forcedSalesThisMonth: credit.forcedSalesThisMonth,
    netWorthYen: computeNetWorthYen(state),
    stockIndexPoints: computeStockIndex(state, false),
    referenceStockIndexPoints: computeStockIndex(state, true),
    acquisitionGauge: state.acquisitionGauge,
    events,
  };
}

/** Single public mutation path for the multi-asset core. */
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
        if (!isAssetListedAt(asset, draft.turnIndex)) {
          throw new RuleError(
            'ASSET_NOT_LISTED',
            `${asset.id} (${asset.name}) is not listed until turn ${asset.ipoTurnIndex ?? 0}`,
          );
        }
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
      case 'BuyLand': {
        events.push(buyLandParcel(draft, command.parcelId));
        break;
      }
      case 'SellLand': {
        events.push(sellLandParcel(draft, command.parcelId).event);
        break;
      }
      case 'BuyOwnShares':
      case 'SellOwnShares': {
        requirePositiveSafeInteger(command.qty, 'qty', 'INVALID_QUANTITY');
        events.push(tradeOwnShares(draft, command.type === 'BuyOwnShares' ? 'buy' : 'sell', command.qty));
        break;
      }
      case 'RevalueLand': {
        events.push(startLandRevaluation(draft, command.parcelId));
        break;
      }
      case 'ExecuteService': {
        const product = productDefinition(draft, command.productId);
        if (product.type !== 'service' || product.collateral !== 'land') {
          throw new RuleError('UNSUPPORTED_SERVICE', `${product.id} is not a land sale service`);
        }
        events.push(sellLandParcel(draft, command.parcelId, { viaService: product.id }).event);
        break;
      }
      case 'Borrow': {
        events.push(...borrowFromProduct(draft, command.productId, command.amountYen));
        break;
      }
      case 'Repay': {
        events.push(repayContract(draft, command.contractId, command.amountYen));
        break;
      }
      case 'MarkNewsRead': {
        const newsItem = draft.scenario.news.find((item) => item.id === command.newsId);
        if (!newsItem) throw new RuleError('UNKNOWN_NEWS', `Unknown news ${command.newsId}`);
        if (newsItem.atTurn > draft.turnIndex) {
          throw new RuleError('NEWS_LOCKED', `News ${command.newsId} has not unlocked yet`);
        }
        if (!draft.readNewsIds.includes(newsItem.id)) {
          draft.readNewsIds.push(newsItem.id);
          events.push({
            type: 'NewsRead',
            turnIndex: draft.turnIndex,
            details: { newsId: newsItem.id, title: newsItem.title },
          });
        }
        break;
      }
      case 'AdvanceMonth': {
        if (draft.turnIndex >= draft.scenario.turns) throw new RuleError('GAME_OVER', 'No turns remain');
        const closingTurn = draft.turnIndex;

        // 1. Refresh all listed stock markets to the frozen reference path.
        //    Unlisted stocks (mid-game IPOs) wait silently until ipoTurnIndex.
        for (const asset of draft.scenario.assets) {
          if (!isAssetListedAt(asset, closingTurn)) continue;
          const currentReference = currentReferencePrice(draft, asset.id);
          const newReference = asset.referenceClosesYen[closingTurn]!;
          const event = refreshAssetMarketAtClose(draft, asset.id, closingTurn, currentReference, newReference);
          events.push(event);
        }

        // 2. Refresh all land parcel market values (no pending appraisal lock).
        events.push(...refreshLandMarketAtClose(draft, closingTurn));

        // 3. Advance turn index, apply public-notice revaluations, and emit IPO events.
        draft.turnIndex = closingTurn + 1;
        events.push(...applyPendingLandRevaluations(draft));
        if (draft.turnIndex < draft.scenario.turns) {
          for (const asset of draft.scenario.assets) {
            if ((asset.ipoTurnIndex ?? 0) === draft.turnIndex && draft.turnIndex > 0) {
              events.push({
                type: 'AssetListed',
                turnIndex: draft.turnIndex,
                details: {
                  assetId: asset.id,
                  ticker: asset.ticker,
                  name: asset.name,
                  ipoPriceYen: asset.initialReferencePriceYen,
                },
              });
            }
          }
        }

        // 4. Settle income, interest, maturing rollover, cash-first margin calls, and default/bankruptcy.
        const creditResult = settleMonthCloseCredit(draft, closingTurn);
        events.push(...creditResult.events);

        // 5. Unlock news events for the newly entered turn and update acquisition gauge.
        if (!draft.ended && draft.turnIndex < draft.scenario.turns) {
          for (const item of draft.scenario.news) {
            if (item.atTurn === draft.turnIndex) {
              if (item.gaugeDelta !== 0) {
                draft.acquisitionGauge = clampInt(draft.acquisitionGauge + item.gaugeDelta, 0, 10_000);
              }
              events.push({
                type: 'NewsUnlocked',
                turnIndex: draft.turnIndex,
                details: {
                  newsId: item.id,
                  title: item.title,
                  gaugeDelta: item.gaugeDelta,
                  acquisitionGauge: draft.acquisitionGauge,
                },
              });
            }
          }
        }

        if (!draft.ended && draft.turnIndex >= draft.scenario.turns) {
          draft.ended = true;
          draft.endReason = 'HORIZON';
        }

        const report = buildReport(draft, closingTurn, [...events], creditResult);
        const closedEvent: MultiEngineEvent = {
          type: 'MonthClosed',
          turnIndex: closingTurn,
          details: {
            turnIndex: closingTurn,
            monthLabel: report.monthLabel,
            actId: report.actId,
            closedPriceCount: Object.keys(report.closingPricesYen).length,
            stockIndexPoints: report.stockIndexPoints,
            totalDebtYen: report.totalDebtYen,
            dividendIncomeYen: report.dividendIncomeYen,
            rentIncomeYen: report.rentIncomeYen,
            forcedSalesThisMonth: report.forcedSalesThisMonth,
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
  const displayTurn = state.ended ? Math.min(state.turnIndex, state.scenario.turns - 1) : Math.min(state.turnIndex, state.scenario.turns - 1);
  const markets = state.scenario.assets.map((asset) => {
    const market = state.markets[asset.id]!;
    const reference = currentReferencePrice(state, asset.id);
    const liquidity = assetLadderTotals(state, asset.id);
    const ipoTurnIndex = asset.ipoTurnIndex ?? 0;
    return {
      assetId: asset.id,
      ticker: asset.ticker,
      name: asset.name,
      sector: asset.sector,
      listed: isAssetListedAt(asset, displayTurn),
      ipoTurnIndex,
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
    const ipoTurnIndex = asset.ipoTurnIndex ?? 0;
    return {
      assetId: asset.id,
      ticker: asset.ticker,
      name: asset.name,
      listed: isAssetListedAt(asset, displayTurn),
      ipoTurnIndex,
      qty: position.qty,
      costYen: position.costYen,
      priceYen: price,
      marketValueYen: value,
      unrealizedPnlYen: value - position.costYen,
    };
  });
  const land = state.scenario.landParcels.map((parcelDef) => {
    const parcel = state.land[parcelDef.id]!;
    const quote = quoteLandSale(state, parcelDef.id);
    return {
      parcelId: parcelDef.id,
      name: parcelDef.name,
      kind: parcelDef.kind,
      district: parcelDef.district,
      x: parcelDef.x,
      y: parcelDef.y,
      lon: parcelDef.lon,
      lat: parcelDef.lat,
      radiusM: parcelDef.radiusM,
      owned: parcel.owned,
      costYen: parcel.costYen,
      marketValueYen: parcel.marketValueYen,
      reportedValueYen: parcel.reportedValueYen,
      pendingRevaluationValueYen: parcel.pendingRevaluationValueYen,
      pendingRevaluationEffectiveTurnIndex: parcel.pendingRevaluationEffectiveTurnIndex,
      referenceValueYen: currentLandReferenceValue(state, parcelDef.id),
      sellQuoteYen: quote.netProceedsYen,
      unrealizedPnlYen: parcel.owned ? parcel.marketValueYen - parcel.costYen : 0,
    };
  });
  const company = {
    totalShares: totalOwnCompanyShares(state),
    playerShares: state.company.playerShares,
    externalShares: externalOwnShares(state),
    playerStakeBp: playerStakeBp(state),
    reportedNetWorthYen: computeReportedNetWorthYen(state),
    sharePriceYen: ownSharePriceYen(state),
    marketCapYen: companyMarketCapYen(state),
    playerStakeValueYen: playerOwnShareValueYen(state),
    tradedThisTurn: ownShareTradedThisTurn(state),
  };
  const pools = {
    stock: poolSummary(state, 'stock'),
    land: poolSummary(state, 'land'),
    unsecured: poolSummary(state, 'unsecured'),
  };
  const products = state.scenario.bankProducts.map((product) => {
    if (product.type !== 'loan') {
      return {
        id: product.id,
        name: product.name,
        type: product.type,
        collateral: product.collateral,
        annualRateBp: null,
        shortBp: null,
        capacityYen: 0,
        availableYen: 0,
      };
    }
    const poolId = poolIdForCollateral(product.collateral);
    return {
      id: product.id,
      name: product.name,
      type: product.type,
      collateral: product.collateral,
      annualRateBp: productAnnualRateBp(state, product),
      shortBp: productShortBp(state, product),
      capacityYen: poolCapacityYen(state, poolId),
      availableYen: poolAvailableYen(state, poolId),
    };
  });
  const productNames = new Map(state.scenario.bankProducts.map((product) => [product.id, product.name]));
  const contracts = state.contracts.map((contract) => ({
    contractId: contract.terms.contractId,
    productId: contract.terms.productId,
    productName: productNames.get(contract.terms.productId) ?? contract.terms.productId,
    poolId: contract.terms.poolId,
    isShortTerm: contract.terms.isShortTerm,
    originalPrincipalYen: contract.terms.originalPrincipalYen,
    annualRateBp: contract.terms.annualRateBp,
    termMonths: contract.terms.termMonths,
    openedTurnIndex: contract.terms.openedTurnIndex,
    maturityTurnIndex: contract.terms.maturityTurnIndex,
    principalYen: contract.balance.principalYen,
    unpaidInterestYen: contract.balance.unpaidInterestYen,
    status: contract.balance.status,
  }));
  const news = state.scenario.news
    .filter((item) => item.atTurn <= displayTurn)
    .map((item) => ({
      id: item.id,
      atTurn: item.atTurn,
      title: item.title,
      text: item.text,
      gaugeDelta: item.gaugeDelta,
      read: state.readNewsIds.includes(item.id),
    }));
  const unreadNewsCount = news.filter((item) => !item.read).length;

  return {
    schemaVersion: 3,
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
    land,
    company,
    pools,
    products,
    contracts,
    news,
    unreadNewsCount,
    acquisitionGauge: state.acquisitionGauge,
    totalDebtYen: totalDebtYen(state),
    totalUnpaidInterestYen: totalUnpaidInterestYen(state),
    forcedSaleCount: state.forcedSaleCount,
    netWorthYen: computeNetWorthYen(state),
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
  if (!isRecord(parsed) || parsed.schemaVersion !== 3) {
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
