import type { ContractStatus, EndReason, EventValue, LadderOrder, PoolId } from '../types';

/**
 * Multi-asset scenario-driven engine model (Stages A–D).
 *
 * This module is deliberately separate from the frozen Phase 1 single-asset
 * API (`src/engine/index.ts`). The old API stays available to the existing
 * v2 preview; new multi-asset work only targets `src/engine/multi/index.ts`.
 */
export type MultiCollateralKind = 'none' | 'stock' | 'land';
export type MultiPoolId = 'stock' | 'land' | 'unsecured';
export type MultiBankProductType = 'loan' | 'service';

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
  /** Optional sector/industry label for presentation layers. */
  sector?: string | undefined;
  /** Optional zero-based turn when the stock lists (IPO). Defaults to 0 (listed at game start). */
  ipoTurnIndex?: number;
  initialReferencePriceYen: number;
  /** Frozen reference closes for turn 0..turns-1; each is a multiple of tickSizeYen. */
  referenceClosesYen: readonly number[];
  tickSizeYen: number;
  market: MultiMarketProfile;
  /** Fixed index weight in bp; asset weights sum to 10000. */
  indexWeightBp: number;
}

/**
 * Whole, indivisible land parcel. Map coordinates `x`/`y` (0..1000) are kept as
 * metadata for the deferred map-based purchasing UI.
 */
export interface MultiLandParcelDefinition {
  id: string;
  name: string;
  kind: string;
  district?: string | undefined;
  x: number;
  y: number;
  lon?: number | undefined;
  lat?: number | undefined;
  radiusM?: number | undefined;
  initialValueYen: number;
  /** Frozen market reference values for turn 0..turns-1 (yen). */
  referenceValuesYen: readonly number[];
  baseSellSlippageBp: number;
  maxSellSlippageBp: number;
}

export interface MultiBankProductDefinition {
  id: string;
  name: string;
  type: MultiBankProductType;
  collateral: MultiCollateralKind;
  limitBasis?: 'equity' | 'collateral';
  limitBp?: number;
  rateSpreadBp?: number;
  /** If non-null, overrides policy.newBorrowShortBp for new loans. */
  fixedShortBp?: number | null;
}

export interface MultiNewsDefinition {
  id: string;
  /** Zero-based turn index when this news unlocks. */
  atTurn: number;
  title: string;
  text: string;
  /** Optional delta applied to the acquisition pressure gauge on unlock. */
  gaugeDelta: number;
}

export interface MultiCreditConfig {
  shortTermMonths: number;
  longTermMonths: number;
  rolloverShortPenaltyBp: number;
  forcedSaleFeeBp: number;
  acquisitionGaugeStart: number;
}

export interface MigrationMonthPolicy {
  policyRateAnnualBp: number;
  stockDiscountBp: number;
  stockPoolLtvBp: number;
  landPoolLtvBp: number;
  landApprFactorBp: number;
  dividendYieldAnnualBp: number;
  rentYieldAnnualBp: number;
  landStressSlippageBp: number;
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

export interface MultiCompanyConfig {
  totalShares: number;
  initialPlayerShares: number;
}

export interface MultiStockScenario {
  id: string;
  rulesVersion: string;
  title: string;
  turns: number;
  calendar: { startYear: number; startMonth: number };
  acts: readonly ScenarioActDefinition[];
  assets: readonly MultiStockAssetDefinition[];
  landParcels: readonly MultiLandParcelDefinition[];
  bankProducts: readonly MultiBankProductDefinition[];
  news: readonly MultiNewsDefinition[];
  credit: MultiCreditConfig;
  policyByTurn: readonly MigrationMonthPolicy[];
  company: MultiCompanyConfig;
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

export interface MultiLandState {
  owned: boolean;
  costYen: number;
  /** Current game market value (scenario reference path, refreshed monthly). */
  marketValueYen: number;
  /** Company-book value used only for the own-company share price. */
  reportedValueYen: number;
  /** Locked value waiting out the one-turn public notice; 0 when none. */
  pendingRevaluationValueYen: number;
  /** Turn when the pending value becomes reported; -1 when none. */
  pendingRevaluationEffectiveTurnIndex: number;
}

export interface MultiCompanyState {
  playerShares: number;
  /** -1 when the player has not traded own shares yet. */
  lastOwnShareTradeTurnIndex: number;
}

export interface MultiLoanTerms {
  readonly contractId: string;
  readonly productId: string;
  readonly poolId: MultiPoolId;
  readonly isShortTerm: boolean;
  readonly originalPrincipalYen: number;
  readonly annualRateBp: number;
  readonly termMonths: number;
  readonly openedTurnIndex: number;
  readonly maturityTurnIndex: number;
}

export interface MultiLoanBalance {
  principalYen: number;
  unpaidInterestYen: number;
  status: ContractStatus;
}

export interface MultiLoanContract {
  terms: MultiLoanTerms;
  balance: MultiLoanBalance;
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
  | { commandId: string; expectedRevision?: number; type: 'BuyLand'; parcelId: string }
  | { commandId: string; expectedRevision?: number; type: 'SellLand'; parcelId: string }
  | { commandId: string; expectedRevision?: number; type: 'BuyOwnShares'; qty: number }
  | { commandId: string; expectedRevision?: number; type: 'SellOwnShares'; qty: number }
  | { commandId: string; expectedRevision?: number; type: 'RevalueLand'; parcelId: string }
  | { commandId: string; expectedRevision?: number; type: 'Borrow'; productId: string; amountYen: number }
  | { commandId: string; expectedRevision?: number; type: 'Repay'; contractId: string; amountYen: number }
  | { commandId: string; expectedRevision?: number; type: 'ExecuteService'; productId: string; parcelId: string }
  | { commandId: string; expectedRevision?: number; type: 'MarkNewsRead'; newsId: string }
  | { commandId: string; expectedRevision?: number; type: 'AdvanceMonth' };

export type MultiCommandType = MultiCommand['type'];

export interface MultiMonthPositionSnapshot {
  assetId: string;
  qty: number;
  costYen: number;
  priceYen: number;
  marketValueYen: number;
}

export interface MultiMonthLandSnapshot {
  parcelId: string;
  owned: boolean;
  costYen: number;
  marketValueYen: number;
  reportedValueYen: number;
  pendingRevaluationValueYen: number;
  pendingRevaluationEffectiveTurnIndex: number;
}

export interface MultiMonthCompanySnapshot {
  totalShares: number;
  playerShares: number;
  externalShares: number;
  playerStakeBp: number;
  reportedNetWorthYen: number;
  sharePriceYen: number;
  marketCapYen: number;
  playerStakeValueYen: number;
}

export interface MultiMonthContractSnapshot {
  contractId: string;
  productId: string;
  poolId: MultiPoolId;
  isShortTerm: boolean;
  principalYen: number;
  unpaidInterestYen: number;
  status: ContractStatus;
}

export interface MultiMonthReport {
  turnIndex: number;
  monthLabel: string;
  actId: number;
  referencePricesYen: Record<string, number>;
  closingPricesYen: Record<string, number>;
  positions: MultiMonthPositionSnapshot[];
  land: MultiMonthLandSnapshot[];
  company: MultiMonthCompanySnapshot;
  contracts: MultiMonthContractSnapshot[];
  cashYen: number;
  totalDebtYen: number;
  unpaidInterestYen: number;
  dividendIncomeYen: number;
  rentIncomeYen: number;
  forcedSalesThisMonth: number;
  netWorthYen: number;
  stockIndexPoints: number;
  referenceStockIndexPoints: number;
  acquisitionGauge: number;
  events: MultiEngineEvent[];
}

export interface MultiGameState {
  schemaVersion: 3;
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
  land: Record<string, MultiLandState>;
  company: MultiCompanyState;
  contracts: MultiLoanContract[];
  nextContractNumber: number;
  forcedSaleCount: number;
  acquisitionGauge: number;
  readNewsIds: string[];
  rng: { seed: number; state: number; drawCount: number };
  journal: MultiEngineEvent[];
  reports: MultiMonthReport[];
  receipts: Record<string, MultiCommandReceipt>;
}

export interface MultiMarketView {
  assetId: string;
  ticker: string;
  name: string;
  sector?: string | undefined;
  listed: boolean;
  ipoTurnIndex: number;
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
  listed: boolean;
  ipoTurnIndex: number;
  qty: number;
  costYen: number;
  priceYen: number;
  marketValueYen: number;
  unrealizedPnlYen: number;
}

export interface MultiLandView {
  parcelId: string;
  name: string;
  kind: string;
  district?: string | undefined;
  x: number;
  y: number;
  lon?: number | undefined;
  lat?: number | undefined;
  radiusM?: number | undefined;
  owned: boolean;
  costYen: number;
  marketValueYen: number;
  reportedValueYen: number;
  pendingRevaluationValueYen: number;
  pendingRevaluationEffectiveTurnIndex: number;
  referenceValueYen: number;
  sellQuoteYen: number;
  unrealizedPnlYen: number;
}

export interface MultiCompanyView {
  totalShares: number;
  playerShares: number;
  externalShares: number;
  playerStakeBp: number;
  reportedNetWorthYen: number;
  sharePriceYen: number;
  marketCapYen: number;
  playerStakeValueYen: number;
  tradedThisTurn: boolean;
}

export interface MultiPoolSummaryView {
  poolId: MultiPoolId;
  collateralValueYen: number;
  capacityYen: number;
  debtYen: number;
  availableYen: number;
}

export interface MultiProductView {
  id: string;
  name: string;
  type: MultiBankProductType;
  collateral: MultiCollateralKind;
  annualRateBp: number | null;
  shortBp: number | null;
  capacityYen: number;
  availableYen: number;
}

export interface MultiContractView {
  contractId: string;
  productId: string;
  productName: string;
  poolId: MultiPoolId;
  isShortTerm: boolean;
  originalPrincipalYen: number;
  annualRateBp: number;
  termMonths: number;
  openedTurnIndex: number;
  maturityTurnIndex: number;
  principalYen: number;
  unpaidInterestYen: number;
  status: ContractStatus;
}

export interface MultiNewsView {
  id: string;
  atTurn: number;
  title: string;
  text: string;
  gaugeDelta: number;
  read: boolean;
}

export interface MultiGameView {
  schemaVersion: 3;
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
  land: MultiLandView[];
  company: MultiCompanyView;
  pools: Record<MultiPoolId, MultiPoolSummaryView>;
  products: MultiProductView[];
  contracts: MultiContractView[];
  news: MultiNewsView[];
  unreadNewsCount: number;
  acquisitionGauge: number;
  totalDebtYen: number;
  totalUnpaidInterestYen: number;
  forcedSaleCount: number;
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
