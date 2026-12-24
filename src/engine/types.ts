/**
 * Phase 1 is intentionally one asset, one collateral pool, one loan product and
 * one currency. The IDs stay explicit so later phases can add assets/pools
 * without changing contract or command ownership rules.
 */
export type PoolId = 'core' | 'trend' | 'value' | 'riskAverse' | 'backstop';
export type CollateralPoolId = 'stock';
export type ContractStatus = 'active' | 'delinquent' | 'defaulted' | 'closed';
export type EndReason = 'NONE' | 'HORIZON' | 'DEFAULT' | 'BANKRUPTCY';

export interface Phase1Config {
  readonly version: string;
  readonly asset: {
    readonly id: string;
    readonly name: string;
    readonly totalFloatQty: number;
    readonly tickSizeYen: number;
    /** Fixed reference closes. Index t is the reference for month index t. */
    readonly referencePrices: readonly number[];
  };
  readonly startingMonth: { readonly year: number; readonly month: number };
  readonly initialCashYen: number;
  readonly fees: {
    readonly buyCommissionBp: number;
    readonly sellCommissionBp: number;
    readonly sellTaxBp: number;
  };
  readonly market: {
    readonly volatilityAlphaBp: number;
    readonly initialVolatilityBp: number;
    readonly maxVolatilityBp: number;
    readonly core: {
      readonly initialInventoryQty: number;
      readonly depthShares: number;
      readonly minInventoryQty: number;
      readonly maxInventoryQty: number;
    };
    readonly trend: {
      readonly initialInventoryQty: number;
      readonly maxLongQty: number;
      readonly maxShortQty: number;
      readonly fullScaleBp: number;
    };
    readonly value: {
      readonly initialInventoryQty: number;
      readonly maxLongQty: number;
      readonly maxShortQty: number;
      readonly fullScaleBp: number;
      readonly entryBandBp: number;
    };
    readonly riskAverse: {
      readonly initialInventoryQty: number;
      readonly minInventoryQty: number;
      readonly maxInventoryQty: number;
      readonly bidDepthShares: number;
      readonly askDepthShares: number;
      readonly halfSpreadBp: number;
      readonly maxHalfSpreadBp: number;
      readonly concentrationSpreadBp: number;
      readonly volatilitySpreadBp: number;
      readonly bidDepthConcentrationWeightBp: number;
      readonly bidDepthVolatilityWeightBp: number;
      readonly minBidDepthFactorBp: number;
    };
    readonly backstop: {
      readonly ceilingBp: number;
      readonly softStartBp: number;
      readonly softMaxShares: number;
      readonly hardSupplyShares: number;
    };
  };
  readonly loan: {
    readonly productId: string;
    readonly annualRateBp: number;
    readonly termMonths: number;
    readonly poolId: CollateralPoolId;
    readonly discountBp: number;
    readonly ltvBp: number;
  };
  readonly settlement: {
    readonly forcedSaleFeeBp: number;
  };
  readonly limits: {
    readonly maxMoneyYen: number;
    readonly maxQuantity: number;
    readonly maxOrderQty: number;
  };
}

export interface LoanTerms {
  readonly contractId: string;
  readonly productId: string;
  readonly poolId: CollateralPoolId;
  readonly originalPrincipalYen: number;
  readonly annualRateBp: number;
  readonly termMonths: number;
  readonly openedMonthIndex: number;
  readonly maturityMonthIndex: number;
}

export interface LoanBalance {
  principalYen: number;
  unpaidInterestYen: number;
  status: ContractStatus;
}

export interface LoanContract {
  terms: LoanTerms;
  balance: LoanBalance;
}

export type EventValue = string | number | boolean | null;

export interface EngineEvent {
  type: string;
  monthIndex: number;
  details: Record<string, EventValue>;
}

/**
 * One resting order in the step's shared liquidity ladder. Orders are placed
 * only at a market-step boundary and are not repriced in response to player
 * orders during that step. A marketable player order consumes them by price.
 */
export interface LadderOrder {
  id: number;
  poolId: PoolId;
  side: 'buy' | 'sell';
  priceYen: number;
  remainingQty: number;
}

export interface MonthReport {
  monthIndex: number;
  monthLabel: string;
  referencePriceYen: number;
  previousPriceYen: number;
  closingPriceYen: number;
  cashYen: number;
  positionQty: number;
  positionCostYen: number;
  poolDebtYen: number;
  poolCapacityYen: number;
  availableBorrowingYen: number;
  netWorthYen: number;
  forcedSalesThisMonth: number;
  contracts: Array<{
    contractId: string;
    principalYen: number;
    unpaidInterestYen: number;
    status: ContractStatus;
  }>;
  events: EngineEvent[];
}

export interface CommandReceipt {
  commandId: string;
  commandType: CommandType;
  commandFingerprint: string;
  revision: number;
  summary: Record<string, EventValue>;
  events: EngineEvent[];
}

export type Command =
  | { commandId: string; expectedRevision?: number; type: 'BuyStock'; qty: number }
  | { commandId: string; expectedRevision?: number; type: 'SellStock'; qty: number }
  | { commandId: string; expectedRevision?: number; type: 'Borrow'; amountYen: number }
  | { commandId: string; expectedRevision?: number; type: 'Repay'; contractId: string; amountYen: number }
  | { commandId: string; expectedRevision?: number; type: 'AdvanceMonth' };

export type CommandType = Command['type'];

export interface GameState {
  schemaVersion: 1;
  config: Phase1Config;
  revision: number;
  /** Decision month. 0 is the first reference price; it advances only after a successful month close. */
  monthIndex: number;
  ended: boolean;
  endReason: EndReason;
  cashYen: number;
  position: { qty: number; costYen: number };
  market: {
    priceYen: number;
    volatilityBp: number;
    inventories: Record<PoolId, number>;
    /** Frozen liquidity for the current market step. */
    ladder: LadderOrder[];
    nextLadderOrderId: number;
  };
  contracts: LoanContract[];
  nextContractNumber: number;
  forcedSaleCount: number;
  journal: EngineEvent[];
  monthReports: MonthReport[];
  receipts: Record<string, CommandReceipt>;
}

export interface GameError {
  code: string;
  message: string;
}

export type DispatchResult =
  | { ok: true; state: GameState; receipt: CommandReceipt }
  | { ok: false; state: GameState; error: GameError };

export interface GameView {
  monthIndex: number;
  monthLabel: string;
  ended: boolean;
  endReason: EndReason;
  referencePriceYen: number;
  priceYen: number;
  capPriceYen: number;
  cashYen: number;
  positionQty: number;
  positionCostYen: number;
  marketValueYen: number;
  poolDebtYen: number;
  poolCapacityYen: number;
  availableBorrowingYen: number;
  netWorthYen: number;
  unpaidInterestYen: number;
  forcedSaleCount: number;
  concentrationBp: number;
  volatilityBp: number;
  riskAverse: {
    halfSpreadBp: number;
    bidDepthFactorBp: number;
    effectiveBidDepthShares: number;
  };
  contracts: Array<{
    contractId: string;
    productId: string;
    poolId: CollateralPoolId;
    annualRateBp: number;
    termMonths: number;
    maturityMonthIndex: number;
    principalYen: number;
    unpaidInterestYen: number;
    status: ContractStatus;
  }>;
}

export interface PoolDemands {
  core: number;
  trend: number;
  value: number;
  riskAverse: number;
  backstop: number;
  player: number;
  total: number;
}
