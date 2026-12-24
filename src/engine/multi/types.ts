import type { EndReason, EventValue, LadderOrder, PoolId } from '../types';

/**
 * Stage A migration model: Scenario-driven twelve-stock stock market.
 *
 * This module is deliberately separate from the frozen Phase 1 single-asset
 * API (`src/engine/index.ts`). The old API stays available to the existing
 * v2 preview; new multi-asset work only targets `src/engine/multi/index.ts`.
 */
export interface MultiMarketProfile {
  totalFloatQty: number;
  volatilityAlphaBp: number;
  initialVolatilityBp: number;
  maxVolatilityBp: number;
  core: {
    initialInventoryQty: number;
    depthShares: number;
    minInventoryQty: number;
    maxInventoryQty: number;
  };
  trend: {
    initialInventoryQty: number;
    maxLongQty: number;
    maxShortQty: number;
    fullScaleBp: number;
  };
  value: {
    initialInventoryQty: number;
    maxLongQty: number;
    maxShortQty: number;
    fullScaleBp: number;
    entryBandBp: number;
  };
  riskAverse: {
    initialInventoryQty: number;
    minInventoryQty: number;
    maxInventoryQty: number;
    bidDepthShares: number;
    askDepthShares: number;
    halfSpreadBp: number;
    maxHalfSpreadBp: number;
    concentrationSpreadBp: number;
    volatilitySpreadBp: number;
    bidDepthConcentrationWeightBp: number;
    bidDepthVolatilityWeightBp: number;
    minBidDepthFactorBp: number;
  };
  backstop: {
    ceilingBp: number;
    softStartBp: number;
    softMaxShares: number;
    hardSupplyShares: number;
  };
}

export interface MultiStockAssetDefinition {
  id: string;
  ticker: string;
  name: string;
  initialReferencePriceYen: number;
  /** Frozen reference closes for turn 0..turns-1; each is a multiple of tickSizeYen. */
  referenceClosesYen: readonly number[];
  tickSizeYen: number;
  market: MultiMarketProfile;
  /** Fixed index weight in bp; asset weights sum to 10000. */
  indexWeightBp: number;
}

export interface MigrationMonthPolicy {
  policyRateAnnualBp: number;
  stockDiscountBp: number;
  stockPoolLtvBp: number;
  newBorrowShortBp: number;
  rolloverBaseBp: number;
}

export interface ScenarioActDefinition {
  id: number;
  name: string;
  pressure: string;
  note: string;
  /** Inclusive zero-based turns. */
  firstTurn: number;
  lastTurn: number;
}

export interface MultiStockScenario {
  id: string;
  rulesVersion: string;
  title: string;
  turns: number;
  calendar: { startYear: number; startMonth: number };
  acts: readonly ScenarioActDefinition[];
  assets: readonly MultiStockAssetDefinition[];
  policyByTurn: readonly MigrationMonthPolicy[];
  initialCashYen: number;
  fees: {
    buyCommissionBp: number;
    sellCommissionBp: number;
    sellTaxBp: number;
  };
  limits: {
    maxMoneyYen: number;
    maxQuantity: number;
    maxOrderQty: number;
  };
  gameplaySeed: number;
  provenance: string;
}

export interface MultiPosition {
  qty: number;
  costYen: number;
}

export interface MultiMarketState {
  priceYen: number;
  volatilityBp: number;
  inventories: Record<PoolId, number>;
  ladder: LadderOrder[];
  nextLadderOrderId: number;
}

export interface MultiEngineEvent {
  type: string;
  turnIndex: number;
  details: Record<string, EventValue>;
}

export interface MultiCommandReceipt {
  commandId: string;
  commandType: MultiCommandType;
  commandFingerprint: string;
  revision: number;
  summary: Record<string, EventValue>;
  events: MultiEngineEvent[];
}

export type MultiCommand =
  | { commandId: string; expectedRevision?: number; type: 'BuyAsset'; assetId: string; qty: number }
  | { commandId: string; expectedRevision?: number; type: 'SellAsset'; assetId: string; qty: number }
  | { commandId: string; expectedRevision?: number; type: 'AdvanceMonth' };

export type MultiCommandType = MultiCommand['type'];

export interface MultiMonthPositionSnapshot {
  assetId: string;
  qty: number;
  costYen: number;
  priceYen: number;
  marketValueYen: number;
}

export interface MultiMonthReport {
  turnIndex: number;
  monthLabel: string;
  actId: number;
  referencePricesYen: Record<string, number>;
  closingPricesYen: Record<string, number>;
  positions: MultiMonthPositionSnapshot[];
  cashYen: number;
  netWorthYen: number;
  stockIndexPoints: number;
  referenceStockIndexPoints: number;
  events: MultiEngineEvent[];
}

export interface MultiGameState {
  schemaVersion: 2;
  scenario: MultiStockScenario;
  scenarioId: string;
  rulesVersion: string;
  revision: number;
  /** Zero-based turn to trade/close. After the final close this equals scenario.turns. */
  turnIndex: number;
  ended: boolean;
  endReason: EndReason;
  cashYen: number;
  positions: Record<string, MultiPosition>;
  markets: Record<string, MultiMarketState>;
  rng: { seed: number; state: number; drawCount: number };
  journal: MultiEngineEvent[];
  reports: MultiMonthReport[];
  receipts: Record<string, MultiCommandReceipt>;
}

export interface MultiMarketView {
  assetId: string;
  ticker: string;
  name: string;
  priceYen: number;
  referencePriceYen: number;
  premiumToReferenceBp: number;
  volatilityBp: number;
  concentrationBp: number;
  bidLiquidityQty: number;
  askLiquidityQty: number;
}

export interface MultiPositionView {
  assetId: string;
  ticker: string;
  name: string;
  qty: number;
  costYen: number;
  priceYen: number;
  marketValueYen: number;
  unrealizedPnlYen: number;
}

export interface MultiGameView {
  schemaVersion: 2;
  scenarioId: string;
  rulesVersion: string;
  revision: number;
  turnIndex: number;
  totalTurns: number;
  monthLabel: string;
  act: ScenarioActDefinition | null;
  ended: boolean;
  endReason: EndReason;
  cashYen: number;
  positions: MultiPositionView[];
  markets: MultiMarketView[];
  netWorthYen: number;
  stockIndexPoints: number;
  referenceStockIndexPoints: number;
  currentPolicy: MigrationMonthPolicy | null;
}

export interface MultiGameError {
  code: string;
  message: string;
}

export type MultiDispatchResult =
  | { ok: true; state: MultiGameState; receipt: MultiCommandReceipt }
  | { ok: false; state: MultiGameState; error: MultiGameError };
