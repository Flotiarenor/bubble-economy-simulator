import { RuleError } from '../errors';
import {
  buildLegacyLandParcels,
  LEGACY72_NEWS,
} from './data/legacy72LandAndNews';
import { buildRealJapan60LandParcels } from './data/realJapan60Land';
import {
  LEGACY72_STOCK_REFERENCES,
  LEGACY72_TURNS,
} from './data/legacy72Reference';
import {
  REAL_JAPAN72_BOJ_DISCOUNT_BP,
  REAL_JAPAN72_STOCK_REFERENCES,
  REAL_JAPAN72_TURNS,
} from './data/realJapan72Reference';
import type {
  MigrationMonthPolicy,
  MultiBankProductDefinition,
  MultiMarketProfile,
  MultiNewsDefinition,
  MultiStockAssetDefinition,
  MultiStockScenario,
  ScenarioActDefinition,
} from './types';

const MAX_GRID_LEVELS = 5000;

function makeStockMarketProfile(): MultiMarketProfile {
  // Same strategy shape as the validated Phase 1 profile, scaled to a 100k
  // share float per legacy stock. Each asset gets its own object instance.
  return {
    totalFloatQty: 100_000,
    volatilityAlphaBp: 2500,
    initialVolatilityBp: 0,
    maxVolatilityBp: 10_000,
    core: {
      initialInventoryQty: 65_000,
      depthShares: 60_000,
      minInventoryQty: 0,
      maxInventoryQty: 130_000,
    },
    trend: {
      initialInventoryQty: 0,
      maxLongQty: 10_000,
      maxShortQty: 5000,
      fullScaleBp: 2000,
    },
    value: {
      initialInventoryQty: 0,
      maxLongQty: 10_000,
      maxShortQty: 10_000,
      fullScaleBp: 2000,
      entryBandBp: 200,
    },
    riskAverse: {
      initialInventoryQty: 35_000,
      minInventoryQty: 0,
      maxInventoryQty: 80_000,
      bidDepthShares: 12_000,
      askDepthShares: 20_000,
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
      softMaxShares: 30_000,
      hardSupplyShares: 10_000_000,
    },
  };
}

function legacyActs(): ScenarioActDefinition[] {
  return [
    {
      id: 1,
      name: 'Act 1 · 小公司',
      pressure: '收购压力',
      note: '利率低、放水、抵押松。先活下来，再把杠杆架起来。',
      firstTurn: 0,
      lastTurn: 23,
    },
    {
      id: 2,
      name: 'Act 2 · 融资狂欢',
      pressure: '融资绑定拉满',
      note: '市场热度升温，地价加速。借得越多，账面越漂亮。',
      firstTurn: 24,
      lastTurn: 59,
    },
    {
      id: 3,
      name: 'Act 3 · 债务危机',
      pressure: '利率 > 涨幅、追保、传染',
      note: '地价先暴跌后阴跌，银行收紧鉴定与抵押率。活着比赚得多重要。',
      firstTurn: 60,
      lastTurn: 71,
    },
  ];
}

function legacyBankProducts(): MultiBankProductDefinition[] {
  return [
    {
      id: 'B-001',
      name: '短期无抵押借贷',
      type: 'loan',
      collateral: 'none',
      limitBasis: 'equity',
      limitBp: 3000,
      rateSpreadBp: 100,
      fixedShortBp: 10_000,
    },
    {
      id: 'B-002',
      name: '地产借贷',
      type: 'loan',
      collateral: 'land',
      limitBasis: 'collateral',
      rateSpreadBp: 0,
      fixedShortBp: null,
    },
    {
      id: 'B-003',
      name: '地产出售',
      type: 'service',
      collateral: 'land',
    },
    {
      id: 'B-004',
      name: '股票抵押借贷',
      type: 'loan',
      collateral: 'stock',
      limitBasis: 'collateral',
      rateSpreadBp: 50,
      fixedShortBp: null,
    },
  ];
}

function oldRoundOfTurn(turnIndex: number): number {
  return turnIndex + 1;
}

function oldActOfTurn(turnIndex: number): 1 | 2 | 3 {
  const round = oldRoundOfTurn(turnIndex);
  if (round <= 24) return 1;
  if (round <= 60) return 2;
  return 3;
}

function legacyPolicy(turnIndex: number): MigrationMonthPolicy {
  const round = oldRoundOfTurn(turnIndex);
  const act = oldActOfTurn(turnIndex);
  if (act === 1) {
    return {
      policyRateAnnualBp: 30 * 12,
      stockDiscountBp: 5000,
      stockPoolLtvBp: 7000,
      landPoolLtvBp: 7000,
      landApprFactorBp: 10_500,
      dividendYieldAnnualBp: 200,
      rentYieldAnnualBp: 200,
      landStressSlippageBp: 0,
      newBorrowShortBp: 3500,
      rolloverBaseBp: 9950,
    };
  }
  if (act === 2) {
    return {
      policyRateAnnualBp: 40 * 12,
      stockDiscountBp: 5000,
      stockPoolLtvBp: 7000,
      landPoolLtvBp: 7000,
      landApprFactorBp: 11_000,
      dividendYieldAnnualBp: 200,
      rentYieldAnnualBp: 200,
      landStressSlippageBp: 0,
      newBorrowShortBp: 5000,
      rolloverBaseBp: 9850,
    };
  }
  return {
    policyRateAnnualBp: 85 * 12,
    stockDiscountBp: 5000,
    stockPoolLtvBp: 4500,
    landPoolLtvBp: 4500,
    landApprFactorBp: 9000,
    dividendYieldAnnualBp: 200,
    rentYieldAnnualBp: 200,
    landStressSlippageBp: round <= 62 ? 800 : 1200,
    newBorrowShortBp: 7000,
    rolloverBaseBp: 6800,
  };
}

function proportionalWeightsBp(initialPrices: readonly number[]): number[] {
  const total = initialPrices.reduce((sum, price) => sum + price, 0);
  if (!Number.isSafeInteger(total) || total <= 0) throw new Error('invalid initial reference total');
  const weights = initialPrices.map((price) => Math.floor((price * 10_000) / total));
  const remainders = initialPrices.map((price, index) => ({ index, remainder: (price * 10_000) % total }));
  let remaining = 10_000 - weights.reduce((sum, weight) => sum + weight, 0);
  remainders.sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (const item of remainders) {
    if (remaining <= 0) break;
    weights[item.index] = (weights[item.index] ?? 0) + 1;
    remaining -= 1;
  }
  if (remaining !== 0) throw new Error('index weights did not balance');
  return weights;
}

export function buildLegacy72Scenario(): MultiStockScenario {
  if (LEGACY72_STOCK_REFERENCES.length !== 12) throw new Error('legacy stock reference count must be 12');
  const rawInitialPrices = LEGACY72_STOCK_REFERENCES.map((stock) => stock.initialPriceYen);
  const weights = proportionalWeightsBp(rawInitialPrices);
  const assets: MultiStockAssetDefinition[] = LEGACY72_STOCK_REFERENCES.map((stock, index) => ({
    id: stock.id,
    ticker: stock.ticker,
    name: stock.name,
    initialReferencePriceYen: stock.initialPriceYen,
    referenceClosesYen: [...stock.referenceClosesYen],
    tickSizeYen: stock.tickSizeYen,
    market: makeStockMarketProfile(),
    indexWeightBp: weights[index]!,
  }));
  const policyByTurn = Array.from({ length: LEGACY72_TURNS }, (_, turnIndex) => legacyPolicy(turnIndex));
  return {
    id: 'legacy72-stocks-synthetic-v1',
    rulesVersion: 'own-equity-v1',
    title: '旧题材 72 回合 · 12 只股票 / 8 块地产 / 4 银行产品（合成参考世界线）',
    turns: LEGACY72_TURNS,
    calendar: { startYear: 1985, startMonth: 1 },
    acts: legacyActs(),
    assets,
    landParcels: buildLegacyLandParcels(LEGACY72_TURNS),
    bankProducts: legacyBankProducts(),
    news: LEGACY72_NEWS.map((item) => ({ ...item })),
    credit: {
      shortTermMonths: 12,
      longTermMonths: 36,
      rolloverShortPenaltyBp: 1500,
      forcedSaleFeeBp: 100,
      acquisitionGaugeStart: 6000,
    },
    policyByTurn,
    company: {
      totalShares: 100_000,
      initialPlayerShares: 80_000,
    },
    initialCashYen: 10_000_000,
    fees: {
      buyCommissionBp: 0,
      sellCommissionBp: 0,
      sellTaxBp: 100,
    },
    limits: {
      maxMoneyYen: 1_000_000_000_000_000,
      maxQuantity: 1_000_000_000,
      maxOrderQty: 500_000_000,
    },
    gameplaySeed: 12345,
    provenance:
      '固定合成参考世界线，非真实历史，也非旧原型精确随机/heat轨迹。股票参考路径由 scripts/generate-legacy72-reference.mjs 离线生成后冻结；地产与新闻按旧平衡表参数迁移。',
  };
}

function assertInt(value: unknown, label: string, min = 0, max = Number.MAX_SAFE_INTEGER): asserts value is number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new RuleError('INVALID_SCENARIO', `${label} must be a safe integer in [${min}, ${max}]`);
  }
}

function assertProfile(profile: MultiMarketProfile, assetId: string): void {
  const p = `${assetId}.market`;
  assertInt(profile.totalFloatQty, `${p}.totalFloatQty`, 1);
  assertInt(profile.volatilityAlphaBp, `${p}.volatilityAlphaBp`, 0, 10_000);
  assertInt(profile.initialVolatilityBp, `${p}.initialVolatilityBp`, 0);
  assertInt(profile.maxVolatilityBp, `${p}.maxVolatilityBp`, profile.initialVolatilityBp);
  assertInt(profile.core.initialInventoryQty, `${p}.core.initialInventoryQty`);
  assertInt(profile.core.depthShares, `${p}.core.depthShares`, 1);
  assertInt(profile.core.minInventoryQty, `${p}.core.minInventoryQty`);
  assertInt(profile.core.maxInventoryQty, `${p}.core.maxInventoryQty`, profile.core.minInventoryQty);
  if (
    profile.core.initialInventoryQty < profile.core.minInventoryQty ||
    profile.core.initialInventoryQty > profile.core.maxInventoryQty
  ) {
    throw new RuleError('INVALID_SCENARIO', `${p}.core initial inventory is outside its bounds`);
  }
  if (profile.trend.initialInventoryQty !== 0) {
    throw new RuleError('INVALID_SCENARIO', `${p}.trend initial inventory must be 0`);
  }
  if (profile.value.initialInventoryQty !== 0) {
    throw new RuleError('INVALID_SCENARIO', `${p}.value initial inventory must be 0`);
  }
  assertInt(profile.trend.maxLongQty, `${p}.trend.maxLongQty`);
  assertInt(profile.trend.maxShortQty, `${p}.trend.maxShortQty`);
  assertInt(profile.trend.fullScaleBp, `${p}.trend.fullScaleBp`, 1, 100_000);
  assertInt(profile.value.maxLongQty, `${p}.value.maxLongQty`);
  assertInt(profile.value.maxShortQty, `${p}.value.maxShortQty`);
  assertInt(profile.value.fullScaleBp, `${p}.value.fullScaleBp`, 1, 100_000);
  assertInt(profile.value.entryBandBp, `${p}.value.entryBandBp`);

  const ra = profile.riskAverse;
  assertInt(ra.initialInventoryQty, `${p}.riskAverse.initialInventoryQty`);
  assertInt(ra.minInventoryQty, `${p}.riskAverse.minInventoryQty`);
  assertInt(ra.maxInventoryQty, `${p}.riskAverse.maxInventoryQty`, ra.minInventoryQty);
  if (ra.initialInventoryQty < ra.minInventoryQty || ra.initialInventoryQty > ra.maxInventoryQty) {
    throw new RuleError('INVALID_SCENARIO', `${p}.riskAverse initial inventory is outside its bounds`);
  }
  assertInt(ra.bidDepthShares, `${p}.riskAverse.bidDepthShares`);
  assertInt(ra.askDepthShares, `${p}.riskAverse.askDepthShares`);
  assertInt(ra.halfSpreadBp, `${p}.riskAverse.halfSpreadBp`);
  assertInt(ra.maxHalfSpreadBp, `${p}.riskAverse.maxHalfSpreadBp`, ra.halfSpreadBp);
  assertInt(ra.concentrationSpreadBp, `${p}.riskAverse.concentrationSpreadBp`);
  assertInt(ra.volatilitySpreadBp, `${p}.riskAverse.volatilitySpreadBp`);
  assertInt(ra.bidDepthConcentrationWeightBp, `${p}.riskAverse.bidDepthConcentrationWeightBp`);
  assertInt(ra.bidDepthVolatilityWeightBp, `${p}.riskAverse.bidDepthVolatilityWeightBp`);
  assertInt(ra.minBidDepthFactorBp, `${p}.riskAverse.minBidDepthFactorBp`, 0, 10_000);

  const bs = profile.backstop;
  assertInt(bs.ceilingBp, `${p}.backstop.ceilingBp`, 1, 100_000);
  assertInt(bs.softStartBp, `${p}.backstop.softStartBp`, 0, bs.ceilingBp);
  assertInt(bs.softMaxShares, `${p}.backstop.softMaxShares`);
  assertInt(bs.hardSupplyShares, `${p}.backstop.hardSupplyShares`, 1);

  const initialExternalTotal =
    profile.core.initialInventoryQty +
    profile.trend.initialInventoryQty +
    profile.value.initialInventoryQty +
    profile.riskAverse.initialInventoryQty;
  if (initialExternalTotal !== profile.totalFloatQty) {
    throw new RuleError('INVALID_SCENARIO', `${p}: initial pool inventories must sum to totalFloatQty`);
  }
}

export function validateScenario(scenario: MultiStockScenario): void {
  if (!scenario || typeof scenario !== 'object') throw new RuleError('INVALID_SCENARIO', 'scenario is missing');
  if (typeof scenario.id !== 'string' || scenario.id.trim() === '') {
    throw new RuleError('INVALID_SCENARIO', 'scenario.id is required');
  }
  if (typeof scenario.rulesVersion !== 'string' || scenario.rulesVersion.trim() === '') {
    throw new RuleError('INVALID_SCENARIO', 'scenario.rulesVersion is required');
  }
  assertInt(scenario.turns, 'scenario.turns', 1);
  assertInt(scenario.calendar.startYear, 'scenario.calendar.startYear', 1);
  assertInt(scenario.calendar.startMonth, 'scenario.calendar.startMonth', 1, 12);
  assertInt(scenario.initialCashYen, 'scenario.initialCashYen');
  assertInt(scenario.gameplaySeed, 'scenario.gameplaySeed', 0, 0xffff_ffff);
  assertInt(scenario.limits.maxMoneyYen, 'scenario.limits.maxMoneyYen', 1);
  assertInt(scenario.limits.maxQuantity, 'scenario.limits.maxQuantity', 1);
  assertInt(scenario.limits.maxOrderQty, 'scenario.limits.maxOrderQty', 1, scenario.limits.maxQuantity);
  if (scenario.initialCashYen > scenario.limits.maxMoneyYen) {
    throw new RuleError('INVALID_SCENARIO', 'initial cash exceeds the technical money limit');
  }
  if (!scenario.company || typeof scenario.company !== 'object') {
    throw new RuleError('INVALID_SCENARIO', 'scenario.company is required');
  }
  assertInt(scenario.company.totalShares, 'scenario.company.totalShares', 1, scenario.limits.maxQuantity);
  assertInt(scenario.company.initialPlayerShares, 'scenario.company.initialPlayerShares', 0, scenario.company.totalShares);
  if (scenario.company.initialPlayerShares >= scenario.company.totalShares) {
    throw new RuleError('INVALID_SCENARIO', 'initial external holding must be positive');
  }
  for (const [name, value] of Object.entries(scenario.fees)) {
    assertInt(value, `scenario.fees.${name}`, 0, 10_000);
  }
  if (!Array.isArray(scenario.acts) || scenario.acts.length === 0) {
    throw new RuleError('INVALID_SCENARIO', 'scenario.acts must not be empty');
  }
  const actIds = new Set<number>();
  const covered = new Array<boolean>(scenario.turns).fill(false);
  for (const act of scenario.acts) {
    assertInt(act.id, 'scenario.act.id', 1);
    if (actIds.has(act.id)) throw new RuleError('INVALID_SCENARIO', 'duplicate act id');
    actIds.add(act.id);
    assertInt(act.firstTurn, 'scenario.act.firstTurn');
    assertInt(act.lastTurn, 'scenario.act.lastTurn', act.firstTurn);
    if (act.lastTurn >= scenario.turns) throw new RuleError('INVALID_SCENARIO', 'act exceeds turns');
    for (let t = act.firstTurn; t <= act.lastTurn; t++) {
      if (covered[t]) throw new RuleError('INVALID_SCENARIO', 'acts overlap');
      covered[t] = true;
    }
  }
  if (covered.some((value) => !value)) throw new RuleError('INVALID_SCENARIO', 'acts must cover every turn');

  if (!Array.isArray(scenario.assets) || scenario.assets.length === 0) {
    throw new RuleError('INVALID_SCENARIO', 'scenario.assets must not be empty');
  }
  const assetIds = new Set<string>();
  const tickers = new Set<string>();
  let weightSum = 0;
  for (const asset of scenario.assets) {
    if (typeof asset.id !== 'string' || asset.id.trim() === '') throw new RuleError('INVALID_SCENARIO', 'asset id is required');
    if (typeof asset.ticker !== 'string' || asset.ticker.trim() === '') throw new RuleError('INVALID_SCENARIO', 'asset ticker is required');
    if (typeof asset.name !== 'string' || asset.name.trim() === '') throw new RuleError('INVALID_SCENARIO', 'asset name is required');
    if (assetIds.has(asset.id)) throw new RuleError('INVALID_SCENARIO', `duplicate asset id ${asset.id}`);
    if (tickers.has(asset.ticker)) throw new RuleError('INVALID_SCENARIO', `duplicate ticker ${asset.ticker}`);
    assetIds.add(asset.id);
    tickers.add(asset.ticker);
    if (asset.ipoTurnIndex !== undefined) {
      assertInt(asset.ipoTurnIndex, `${asset.id}.ipoTurnIndex`, 0, scenario.turns - 1);
    }
    assertInt(asset.tickSizeYen, `${asset.id}.tickSizeYen`, 1);
    assertInt(asset.initialReferencePriceYen, `${asset.id}.initialReferencePriceYen`, asset.tickSizeYen);
    if (asset.initialReferencePriceYen % asset.tickSizeYen !== 0) {
      throw new RuleError('INVALID_SCENARIO', `${asset.id}: initial reference must be aligned to tickSizeYen`);
    }
    if (!Array.isArray(asset.referenceClosesYen) || asset.referenceClosesYen.length !== scenario.turns) {
      throw new RuleError('INVALID_SCENARIO', `${asset.id}: reference closes must have exactly scenario.turns entries`);
    }
    for (let t = 0; t < asset.referenceClosesYen.length; t++) {
      const close = asset.referenceClosesYen[t]!;
      assertInt(close, `${asset.id}.referenceClosesYen[${t}]`, asset.tickSizeYen);
      if (close % asset.tickSizeYen !== 0) {
        throw new RuleError('INVALID_SCENARIO', `${asset.id}: reference close ${t} is not aligned to tickSizeYen`);
      }
    }
    assertInt(asset.indexWeightBp, `${asset.id}.indexWeightBp`);
    weightSum += asset.indexWeightBp;
    assertProfile(asset.market, asset.id);
    checkGridDensity(asset);
  }
  if (weightSum !== 10_000) throw new RuleError('INVALID_SCENARIO', `index weights must sum to 10000, got ${weightSum}`);

  if (!Array.isArray(scenario.landParcels)) {
    throw new RuleError('INVALID_SCENARIO', 'scenario.landParcels must be an array');
  }
  const landIds = new Set<string>();
  for (const parcel of scenario.landParcels) {
    if (typeof parcel.id !== 'string' || parcel.id.trim() === '') throw new RuleError('INVALID_SCENARIO', 'land parcel id is required');
    if (landIds.has(parcel.id)) throw new RuleError('INVALID_SCENARIO', `duplicate land parcel id ${parcel.id}`);
    landIds.add(parcel.id);
    if (typeof parcel.name !== 'string' || parcel.name.trim() === '') throw new RuleError('INVALID_SCENARIO', `land ${parcel.id} name is required`);
    if (typeof parcel.kind !== 'string' || parcel.kind.trim() === '') throw new RuleError('INVALID_SCENARIO', `land ${parcel.id} kind is required`);
    assertInt(parcel.x, `${parcel.id}.x`, 0, 1000);
    assertInt(parcel.y, `${parcel.id}.y`, 0, 1000);
    assertInt(parcel.initialValueYen, `${parcel.id}.initialValueYen`, 1);
    assertInt(parcel.baseSellSlippageBp, `${parcel.id}.baseSellSlippageBp`, 0, 10_000);
    assertInt(parcel.maxSellSlippageBp, `${parcel.id}.maxSellSlippageBp`, parcel.baseSellSlippageBp, 10_000);
    if (!Array.isArray(parcel.referenceValuesYen) || parcel.referenceValuesYen.length !== scenario.turns) {
      throw new RuleError('INVALID_SCENARIO', `${parcel.id}: referenceValuesYen must have exactly scenario.turns entries`);
    }
    for (let t = 0; t < parcel.referenceValuesYen.length; t++) {
      assertInt(parcel.referenceValuesYen[t], `${parcel.id}.referenceValuesYen[${t}]`, 1);
    }
  }

  if (!Array.isArray(scenario.bankProducts)) {
    throw new RuleError('INVALID_SCENARIO', 'scenario.bankProducts must be an array');
  }
  const productIds = new Set<string>();
  for (const product of scenario.bankProducts) {
    if (typeof product.id !== 'string' || product.id.trim() === '') throw new RuleError('INVALID_SCENARIO', 'product id is required');
    if (productIds.has(product.id)) throw new RuleError('INVALID_SCENARIO', `duplicate product id ${product.id}`);
    productIds.add(product.id);
    if (product.type !== 'loan' && product.type !== 'service') {
      throw new RuleError('INVALID_SCENARIO', `${product.id}.type must be loan or service`);
    }
    if (product.collateral !== 'none' && product.collateral !== 'stock' && product.collateral !== 'land') {
      throw new RuleError('INVALID_SCENARIO', `${product.id}.collateral is invalid`);
    }
    if (product.type === 'loan') {
      assertInt(product.rateSpreadBp ?? 0, `${product.id}.rateSpreadBp`, -10_000, 10_000);
      if (product.fixedShortBp !== null && product.fixedShortBp !== undefined) {
        assertInt(product.fixedShortBp, `${product.id}.fixedShortBp`, 0, 10_000);
      }
      if (product.limitBasis === 'equity') {
        assertInt(product.limitBp ?? 0, `${product.id}.limitBp`, 0, 10_000);
      }
    }
  }

  if (!Array.isArray(scenario.news)) {
    throw new RuleError('INVALID_SCENARIO', 'scenario.news must be an array');
  }
  const newsIds = new Set<string>();
  for (const item of scenario.news) {
    if (typeof item.id !== 'string' || item.id.trim() === '') throw new RuleError('INVALID_SCENARIO', 'news id is required');
    if (newsIds.has(item.id)) throw new RuleError('INVALID_SCENARIO', `duplicate news id ${item.id}`);
    newsIds.add(item.id);
    assertInt(item.atTurn, `${item.id}.atTurn`, 0, scenario.turns - 1);
    assertInt(item.gaugeDelta, `${item.id}.gaugeDelta`, -10_000, 10_000);
  }

  if (!scenario.credit || typeof scenario.credit !== 'object') {
    throw new RuleError('INVALID_SCENARIO', 'scenario.credit is required');
  }
  assertInt(scenario.credit.shortTermMonths, 'scenario.credit.shortTermMonths', 1, 120);
  assertInt(scenario.credit.longTermMonths, 'scenario.credit.longTermMonths', scenario.credit.shortTermMonths, 240);
  assertInt(scenario.credit.rolloverShortPenaltyBp, 'scenario.credit.rolloverShortPenaltyBp', 0, 10_000);
  assertInt(scenario.credit.forcedSaleFeeBp, 'scenario.credit.forcedSaleFeeBp', 0, 10_000);
  assertInt(scenario.credit.acquisitionGaugeStart, 'scenario.credit.acquisitionGaugeStart', 0, 10_000);

  if (!Array.isArray(scenario.policyByTurn) || scenario.policyByTurn.length !== scenario.turns) {
    throw new RuleError('INVALID_SCENARIO', 'policyByTurn must have exactly scenario.turns entries');
  }
  for (let t = 0; t < scenario.policyByTurn.length; t++) {
    const p = scenario.policyByTurn[t]!;
    assertInt(p.policyRateAnnualBp, `policyByTurn[${t}].policyRateAnnualBp`);
    assertInt(p.stockDiscountBp, `policyByTurn[${t}].stockDiscountBp`, 0, 10_000);
    assertInt(p.stockPoolLtvBp, `policyByTurn[${t}].stockPoolLtvBp`, 0, 10_000);
    assertInt(p.landPoolLtvBp, `policyByTurn[${t}].landPoolLtvBp`, 0, 10_000);
    assertInt(p.landApprFactorBp, `policyByTurn[${t}].landApprFactorBp`, 0, 50_000);
    assertInt(p.dividendYieldAnnualBp, `policyByTurn[${t}].dividendYieldAnnualBp`, 0, 10_000);
    assertInt(p.rentYieldAnnualBp, `policyByTurn[${t}].rentYieldAnnualBp`, 0, 10_000);
    assertInt(p.landStressSlippageBp, `policyByTurn[${t}].landStressSlippageBp`, 0, 10_000);
    assertInt(p.newBorrowShortBp, `policyByTurn[${t}].newBorrowShortBp`, 0, 10_000);
    assertInt(p.rolloverBaseBp, `policyByTurn[${t}].rolloverBaseBp`, 0, 10_000);
  }
}

function checkGridDensity(asset: MultiStockAssetDefinition): void {
  const maxReference = Math.max(
    asset.initialReferencePriceYen,
    ...asset.referenceClosesYen,
  );
  const maxCap = Math.floor((maxReference * (10_000 + asset.market.backstop.ceilingBp)) / 10_000);
  const levels = Math.floor(maxCap / asset.tickSizeYen);
  if (levels > MAX_GRID_LEVELS) {
    throw new RuleError(
      'INVALID_SCENARIO',
      `${asset.id}: ladder grid has ${levels} levels, above the safe limit ${MAX_GRID_LEVELS}; raise tickSizeYen`,
    );
  }
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value as object)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

function realJapanPolicy(turnIndex: number): MigrationMonthPolicy {
  const bojBp = REAL_JAPAN72_BOJ_DISCOUNT_BP[turnIndex] ?? 500;
  // Commercial lending benchmark tracks official BOJ discount rate + 150bp bank spread.
  const policyRateAnnualBp = bojBp + 150;

  if (turnIndex < 24) {
    // 1985-01..1986-12: Plaza Accord & monetary easing ramp-up
    return {
      policyRateAnnualBp,
      stockDiscountBp: 5000,
      stockPoolLtvBp: 7000,
      landPoolLtvBp: 7000,
      landApprFactorBp: 10_500,
      dividendYieldAnnualBp: 200,
      rentYieldAnnualBp: 200,
      landStressSlippageBp: 0,
      newBorrowShortBp: 3500,
      rolloverBaseBp: 9950,
    };
  }
  if (turnIndex < 52) {
    // 1987-01..1989-04: 2.5% BOJ discount floor & bubble expansion
    return {
      policyRateAnnualBp,
      stockDiscountBp: 5000,
      stockPoolLtvBp: 7000,
      landPoolLtvBp: 7000,
      landApprFactorBp: 11_000,
      dividendYieldAnnualBp: 200,
      rentYieldAnnualBp: 200,
      landStressSlippageBp: 0,
      newBorrowShortBp: 5000,
      rolloverBaseBp: 9850,
    };
  }
  if (turnIndex < 62) {
    // 1989-05..1990-02: BOJ tightening cycle begins (first hike 1989-05)
    return {
      policyRateAnnualBp,
      stockDiscountBp: 5000,
      stockPoolLtvBp: 6000,
      landPoolLtvBp: 6500,
      landApprFactorBp: 10_000,
      dividendYieldAnnualBp: 200,
      rentYieldAnnualBp: 200,
      landStressSlippageBp: 300,
      newBorrowShortBp: 6000,
      rolloverBaseBp: 8800,
    };
  }
  // 1990-03..1990-12: MOF total volume control on real-estate lending & credit crunch
  return {
    policyRateAnnualBp,
    stockDiscountBp: 5000,
    stockPoolLtvBp: 4500,
    landPoolLtvBp: 5000,
    landApprFactorBp: 9000,
    dividendYieldAnnualBp: 200,
    rentYieldAnnualBp: 200,
    landStressSlippageBp: turnIndex <= 64 ? 800 : 1200,
    newBorrowShortBp: 7000,
    rolloverBaseBp: 6800,
  };
}

function realJapanNews(): MultiNewsDefinition[] {
  const extra: MultiNewsDefinition[] = [
    {
      id: 'N-IPO-7211',
      atTurn: 47,
      title: '三菱汽车（7211）正式在东京证券交易所挂牌上市',
      text: '三菱汽车工业（7211）完成 IPO 并于本月正式挂牌交易，汽车板块迎来重磅新标的，现已开放个股买卖。',
      gaugeDelta: 150,
    },
    {
      id: 'N-BOJ-HIKE-89',
      atTurn: 52,
      title: '日本央行宣布九年来首次加息，货币政策转向收紧',
      text: '官方贴现率自 2.50% 上调至 3.25%，商业借贷基准与短债续借成本同步抬升，银行开始小幅收紧抵押率。',
      gaugeDelta: 350,
    },
    {
      id: 'N-MOF-CAP-90',
      atTurn: 62,
      title: '大藏省发布房地产融资总量规制通告',
      text: '监管层要求金融机构严格限制地产与股票杠杆扩张，股票/土地抵押池 LTV 上限与短债续借率明显收紧。',
      gaugeDelta: 600,
    },
  ];
  return [...LEGACY72_NEWS.map((item) => ({ ...item })), ...extra].sort(
    (a, b) => a.atTurn - b.atTurn || a.id.localeCompare(b.id),
  );
}

export function buildRealJapan72Scenario(): MultiStockScenario {
  if (REAL_JAPAN72_STOCK_REFERENCES.length !== 24) {
    throw new Error('real Japan stock reference count must be 24');
  }
  const assets: MultiStockAssetDefinition[] = REAL_JAPAN72_STOCK_REFERENCES.map((stock) => ({
    id: stock.id,
    ticker: stock.ticker,
    name: stock.name,
    sector: stock.sector,
    ipoTurnIndex: stock.ipoTurnIndex,
    initialReferencePriceYen: stock.initialReferencePriceYen,
    referenceClosesYen: [...stock.referenceClosesYen],
    tickSizeYen: stock.tickSizeYen,
    market: makeStockMarketProfile(),
    indexWeightBp: stock.indexWeightBp,
  }));
  const policyByTurn = Array.from({ length: REAL_JAPAN72_TURNS }, (_, turnIndex) => realJapanPolicy(turnIndex));
  return {
    id: 'real-japan72-v1',
    rulesVersion: 'own-equity-real-v1',
    title: '日本泡沫实景 72 回合 · 24 只真实东证股票 / 96 块大东京地产 / 真实央行贴现率联动',
    turns: REAL_JAPAN72_TURNS,
    calendar: { startYear: 1985, startMonth: 1 },
    acts: legacyActs(),
    assets,
    landParcels: buildRealJapan60LandParcels(REAL_JAPAN72_TURNS),
    bankProducts: legacyBankProducts(),
    news: realJapanNews(),
    credit: {
      shortTermMonths: 12,
      longTermMonths: 36,
      rolloverShortPenaltyBp: 1500,
      forcedSaleFeeBp: 100,
      acquisitionGaugeStart: 6000,
    },
    policyByTurn,
    company: {
      totalShares: 100_000,
      initialPlayerShares: 80_000,
    },
    initialCashYen: 10_000_000,
    fees: {
      buyCommissionBp: 0,
      sellCommissionBp: 0,
      sellTaxBp: 100,
    },
    limits: {
      maxMoneyYen: 1_000_000_000_000_000,
      maxQuantity: 1_000_000_000,
      maxOrderQty: 500_000_000,
    },
    gameplaySeed: 12345,
    provenance:
      '基于 data/curated/ 真实日本历史数据离线冻结：24 只东证股票采用原表历史名义收盘价 close（非 adj_close），其中 7211 三菱汽车于 1988-12（turn 47）中途挂牌上市；借贷基准利率由真实日本央行贴现率 INTDSRJPM193N + 150bp 商业利差驱动。',
  };
}

export const LEGACY72_SCENARIO: MultiStockScenario = deepFreeze(buildLegacy72Scenario());
export const REAL_JAPAN72_SCENARIO: MultiStockScenario = deepFreeze(buildRealJapan72Scenario());
