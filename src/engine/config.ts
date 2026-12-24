import type { Phase1Config } from './types';

/**
 * Default calibration for Phase 1. All economic weights live here rather than
 * in branches. The reference prices are a fixed synthetic scenario (NOT
 * reported historical 8058 prices); replacing them is a scenario change.
 */
export const defaultPhase1Config: Phase1Config = {
  version: 'phase1-v1',
  asset: {
    id: '8058',
    name: '8058（固定参考路径）',
    totalFloatQty: 1_000_000,
    tickSizeYen: 1,
    referencePrices: [
      800, 815, 835, 850, 875, 905, 930, 960, 990, 1025, 1060, 1100,
      1135, 1175, 1220, 1260, 1310, 1360, 1400, 1450, 1500, 1540, 1570, 1590,
      1580, 1540, 1490, 1420, 1340, 1260, 1170, 1080, 1000, 940, 900, 870,
      880, 910, 950, 1000, 1050, 1100, 1150, 1200, 1250, 1290, 1330, 1370,
    ],
  },
  startingMonth: { year: 1985, month: 1 },
  initialCashYen: 3_000_000,
  fees: {
    buyCommissionBp: 20,
    sellCommissionBp: 20,
    sellTaxBp: 50,
  },
  market: {
    volatilityAlphaBp: 2500,
    initialVolatilityBp: 0,
    maxVolatilityBp: 10_000,
    core: {
      initialInventoryQty: 650_000,
      depthShares: 600_000,
      minInventoryQty: 0,
      maxInventoryQty: 1_300_000,
    },
    trend: {
      initialInventoryQty: 0,
      maxLongQty: 100_000,
      maxShortQty: 50_000,
      fullScaleBp: 2000,
    },
    value: {
      initialInventoryQty: 0,
      maxLongQty: 100_000,
      maxShortQty: 100_000,
      fullScaleBp: 2000,
      entryBandBp: 200,
    },
    riskAverse: {
      initialInventoryQty: 350_000,
      minInventoryQty: 0,
      maxInventoryQty: 800_000,
      bidDepthShares: 120_000,
      askDepthShares: 200_000,
      halfSpreadBp: 80,
      maxHalfSpreadBp: 3000,
      concentrationSpreadBp: 400,
      volatilitySpreadBp: 200,
      bidDepthConcentrationWeightBp: 7000,
      bidDepthVolatilityWeightBp: 5000,
      minBidDepthFactorBp: 500,
    },
    backstop: {
      ceilingBp: 10_000,
      softStartBp: 6000,
      softMaxShares: 300_000,
      hardSupplyShares: 100_000_000,
    },
  },
  loan: {
    productId: 'stock-pool-loan-6.5pct-36m',
    annualRateBp: 650,
    termMonths: 36,
    poolId: 'stock',
    discountBp: 6000,
    ltvBp: 8000,
  },
  settlement: {
    forcedSaleFeeBp: 300,
  },
  limits: {
    maxMoneyYen: 1_000_000_000_000_000,
    maxQuantity: 1_000_000_000,
    maxOrderQty: 500_000_000,
  },
};

function isInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Number.isSafeInteger(value);
}

function integerAtLeast(value: unknown, minimum: number, path: string): asserts value is number {
  if (!isInteger(value) || value < minimum) {
    throw new Error(`Invalid Phase 1 config: ${path} must be an integer >= ${minimum}`);
  }
}

function integerInRange(value: unknown, minimum: number, maximum: number, path: string): asserts value is number {
  integerAtLeast(value, minimum, path);
  if (value > maximum) {
    throw new Error(`Invalid Phase 1 config: ${path} must be <= ${maximum}`);
  }
}

export function validateConfig(config: Phase1Config): void {
  if (config.version.trim() === '') throw new Error('Invalid Phase 1 config: version is required');
  if (config.asset.id.trim() === '') throw new Error('Invalid Phase 1 config: asset.id is required');
  integerAtLeast(config.asset.totalFloatQty, 1, 'asset.totalFloatQty');
  if (config.asset.tickSizeYen !== 1) {
    throw new Error('Invalid Phase 1 config: asset.tickSizeYen must be 1 in Phase 1 (integer yen auction)');
  }
  if (!Array.isArray(config.asset.referencePrices) || config.asset.referencePrices.length === 0) {
    throw new Error('Invalid Phase 1 config: asset.referencePrices must not be empty');
  }
  config.asset.referencePrices.forEach((price, index) => {
    integerAtLeast(price, 1, `asset.referencePrices[${index}]`);
  });
  integerAtLeast(config.startingMonth.year, 1, 'startingMonth.year');
  integerInRange(config.startingMonth.month, 1, 12, 'startingMonth.month');
  integerAtLeast(config.initialCashYen, 0, 'initialCashYen');

  for (const [name, value] of Object.entries(config.fees)) {
    integerInRange(value, 0, 10_000, `fees.${name}`);
  }
  integerAtLeast(config.limits.maxMoneyYen, 1, 'limits.maxMoneyYen');
  if (config.limits.maxMoneyYen > Number.MAX_SAFE_INTEGER) {
    throw new Error('Invalid Phase 1 config: limits.maxMoneyYen must be a safe integer');
  }
  integerAtLeast(config.limits.maxQuantity, 1, 'limits.maxQuantity');
  integerAtLeast(config.limits.maxOrderQty, 1, 'limits.maxOrderQty');
  if (config.limits.maxOrderQty > config.limits.maxQuantity) {
    throw new Error('Invalid Phase 1 config: maxOrderQty must not exceed maxQuantity');
  }
  if (config.initialCashYen > config.limits.maxMoneyYen) {
    throw new Error('Invalid Phase 1 config: initial cash exceeds maxMoneyYen');
  }

  const m = config.market;
  integerInRange(m.volatilityAlphaBp, 0, 10_000, 'market.volatilityAlphaBp');
  integerAtLeast(m.initialVolatilityBp, 0, 'market.initialVolatilityBp');
  integerAtLeast(m.maxVolatilityBp, m.initialVolatilityBp, 'market.maxVolatilityBp');

  integerAtLeast(m.core.depthShares, 1, 'market.core.depthShares');
  integerAtLeast(m.core.minInventoryQty, 0, 'market.core.minInventoryQty');
  integerAtLeast(m.core.maxInventoryQty, m.core.minInventoryQty, 'market.core.maxInventoryQty');
  integerInRange(m.core.initialInventoryQty, m.core.minInventoryQty, m.core.maxInventoryQty, 'market.core.initialInventoryQty');

  integerAtLeast(m.trend.maxLongQty, 0, 'market.trend.maxLongQty');
  integerAtLeast(m.trend.maxShortQty, 0, 'market.trend.maxShortQty');
  integerAtLeast(m.trend.fullScaleBp, 1, 'market.trend.fullScaleBp');
  if (m.trend.initialInventoryQty !== 0) {
    throw new Error('Invalid Phase 1 config: trend initial inventory must be 0 to reproduce the baseline');
  }

  integerAtLeast(m.value.maxLongQty, 0, 'market.value.maxLongQty');
  integerAtLeast(m.value.maxShortQty, 0, 'market.value.maxShortQty');
  integerAtLeast(m.value.fullScaleBp, 1, 'market.value.fullScaleBp');
  integerAtLeast(m.value.entryBandBp, 0, 'market.value.entryBandBp');
  if (m.value.initialInventoryQty !== 0) {
    throw new Error('Invalid Phase 1 config: value initial inventory must be 0 to reproduce the baseline');
  }

  integerAtLeast(m.riskAverse.minInventoryQty, 0, 'market.riskAverse.minInventoryQty');
  integerAtLeast(m.riskAverse.maxInventoryQty, m.riskAverse.minInventoryQty, 'market.riskAverse.maxInventoryQty');
  integerInRange(
    m.riskAverse.initialInventoryQty,
    m.riskAverse.minInventoryQty,
    m.riskAverse.maxInventoryQty,
    'market.riskAverse.initialInventoryQty',
  );
  integerAtLeast(m.riskAverse.bidDepthShares, 0, 'market.riskAverse.bidDepthShares');
  integerAtLeast(m.riskAverse.askDepthShares, 0, 'market.riskAverse.askDepthShares');
  integerAtLeast(m.riskAverse.maxHalfSpreadBp, 0, 'market.riskAverse.maxHalfSpreadBp');
  integerAtLeast(m.riskAverse.halfSpreadBp, 0, 'market.riskAverse.halfSpreadBp');
  if (m.riskAverse.halfSpreadBp > m.riskAverse.maxHalfSpreadBp) {
    throw new Error('Invalid Phase 1 config: riskAverse.halfSpreadBp exceeds maxHalfSpreadBp');
  }
  integerInRange(m.riskAverse.minBidDepthFactorBp, 0, 10_000, 'market.riskAverse.minBidDepthFactorBp');
  integerAtLeast(m.riskAverse.concentrationSpreadBp, 0, 'market.riskAverse.concentrationSpreadBp');
  integerAtLeast(m.riskAverse.volatilitySpreadBp, 0, 'market.riskAverse.volatilitySpreadBp');
  integerAtLeast(m.riskAverse.bidDepthConcentrationWeightBp, 0, 'market.riskAverse.bidDepthConcentrationWeightBp');
  integerAtLeast(m.riskAverse.bidDepthVolatilityWeightBp, 0, 'market.riskAverse.bidDepthVolatilityWeightBp');

  integerInRange(m.backstop.ceilingBp, 1, 100_000, 'market.backstop.ceilingBp');
  integerInRange(m.backstop.softStartBp, 0, m.backstop.ceilingBp, 'market.backstop.softStartBp');
  integerAtLeast(m.backstop.softMaxShares, 0, 'market.backstop.softMaxShares');
  integerAtLeast(m.backstop.hardSupplyShares, 1, 'market.backstop.hardSupplyShares');

  if (m.trend.fullScaleBp > 100_000 || m.value.fullScaleBp > 100_000) {
    throw new Error('Invalid Phase 1 config: satellite fullScaleBp is unreasonably large');
  }

  integerAtLeast(config.loan.termMonths, 1, 'loan.termMonths');
  integerAtLeast(config.loan.annualRateBp, 0, 'loan.annualRateBp');
  integerInRange(config.loan.discountBp, 0, 10_000, 'loan.discountBp');
  integerInRange(config.loan.ltvBp, 0, 10_000, 'loan.ltvBp');
  if (config.loan.discountBp * config.loan.ltvBp >= 10_000 * 10_000) {
    throw new Error('Invalid Phase 1 config: discount * LTV must be strictly below 100% of market value');
  }
  integerInRange(config.settlement.forcedSaleFeeBp, 0, 10_000, 'settlement.forcedSaleFeeBp');

  const initialPoolTotal =
    m.core.initialInventoryQty +
    m.trend.initialInventoryQty +
    m.value.initialInventoryQty +
    m.riskAverse.initialInventoryQty;
  if (initialPoolTotal !== config.asset.totalFloatQty) {
    throw new Error(
      `Invalid Phase 1 config: initial pool inventories must sum to totalFloatQty (${initialPoolTotal} !== ${config.asset.totalFloatQty})`,
    );
  }
}

export function cloneConfig(config: Phase1Config): Phase1Config {
  return structuredClone(config);
}
