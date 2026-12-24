import { InvariantError, RuleError } from '../errors';
import {
  BP,
  clampInt,
  mulDivCeilUnsigned,
  mulDivFloorUnsigned,
  mulDivRoundSigned,
  mulDivRoundUnsigned,
  priceDeviationBp,
  safeAdd,
  safeMul,
  safeSub,
} from '../math';
import type { LadderOrder, PoolId } from '../types';
import type {
  MultiEngineEvent,
  MultiGameState,
  MultiMarketProfile,
  MultiStockAssetDefinition,
} from './types';

export interface MultiRiskMetrics {
  concentrationBp: number;
  volatilityBp: number;
  halfSpreadBp: number;
  bidDepthFactorBp: number;
  effectiveBidDepthShares: number;
}

export interface MultiLadderTradeResult {
  assetId: string;
  requestedQty: number;
  filledQty: number;
  averagePriceYen: number;
  finalPriceYen: number;
  grossYen: number;
  commissionYen: number;
  taxYen: number;
  netCashYen: number;
  realizedPnlYen: number;
  event: MultiEngineEvent | null;
}

const POOL_IDS: readonly PoolId[] = ['core', 'trend', 'value', 'riskAverse', 'backstop'];

function scenarioAndAsset(state: MultiGameState, assetId: string): MultiStockAssetDefinition {
  const asset = state.scenario.assets.find((item) => item.id === assetId);
  if (!asset) throw new RuleError('UNKNOWN_ASSET', `Unknown asset ${assetId}`);
  return asset;
}

function marketOf(state: MultiGameState, assetId: string) {
  const market = state.markets[assetId];
  if (!market) throw new InvariantError(`market is missing for ${assetId}`);
  return market;
}

export function assetConcentrationBp(state: MultiGameState, assetId: string): number {
  const asset = scenarioAndAsset(state, assetId);
  const position = state.positions[assetId];
  const qty = position?.qty ?? 0;
  return Math.min(BP, mulDivFloorUnsigned(qty, BP, asset.market.totalFloatQty, 'asset concentration'));
}

export function riskAverseMetrics(state: MultiGameState, assetId: string): MultiRiskMetrics {
  const asset = scenarioAndAsset(state, assetId);
  const p = asset.market.riskAverse;
  const concentrationBp = assetConcentrationBp(state, assetId);
  const volatilityBp = marketOf(state, assetId).volatilityBp;
  const spreadAdd =
    mulDivFloorUnsigned(concentrationBp, p.concentrationSpreadBp, BP, 'concentration spread') +
    mulDivFloorUnsigned(volatilityBp, p.volatilitySpreadBp, BP, 'volatility spread');
  const halfSpreadBp = Math.min(p.maxHalfSpreadBp, safeAdd(p.halfSpreadBp, spreadAdd, 'half spread'));
  const reduction =
    mulDivFloorUnsigned(concentrationBp, p.bidDepthConcentrationWeightBp, BP, 'concentration depth reduction') +
    mulDivFloorUnsigned(volatilityBp, p.bidDepthVolatilityWeightBp, BP, 'volatility depth reduction');
  const bidDepthFactorBp = Math.max(p.minBidDepthFactorBp, BP - reduction);
  return {
    concentrationBp,
    volatilityBp,
    halfSpreadBp,
    bidDepthFactorBp,
    effectiveBidDepthShares: mulDivFloorUnsigned(p.bidDepthShares, bidDepthFactorBp, BP, 'effective bid depth'),
  };
}

export function capPriceForAsset(asset: MultiStockAssetDefinition, referencePriceYen: number): number {
  if (!Number.isSafeInteger(referencePriceYen) || referencePriceYen < 1) {
    throw new RuleError('INVALID_PRICE', 'reference price must be a positive integer');
  }
  const raw = mulDivFloorUnsigned(referencePriceYen, BP + asset.market.backstop.ceilingBp, BP, 'backstop cap');
  return Math.max(asset.tickSizeYen, Math.floor(raw / asset.tickSizeYen) * asset.tickSizeYen);
}

function coreTargetQty(profile: MultiMarketProfile, market: { inventories: Record<PoolId, number> }, priceYen: number, referencePriceYen: number): number {
  const c = profile.core;
  const shift = mulDivRoundSigned(priceDeviationBp(priceYen, referencePriceYen), c.depthShares, BP, 'core target shift');
  return clampInt(c.initialInventoryQty - shift, c.minInventoryQty, c.maxInventoryQty);
}

function trendTargetQty(profile: MultiMarketProfile, marketPriceYen: number, referencePriceYen: number): number {
  const p = profile.trend;
  const devBp = priceDeviationBp(marketPriceYen, referencePriceYen);
  let target = 0;
  if (devBp > 0) {
    target = mulDivRoundUnsigned(Math.min(devBp, p.fullScaleBp), p.maxLongQty, p.fullScaleBp, 'trend long target');
  } else if (devBp < 0) {
    target = -mulDivRoundUnsigned(Math.min(-devBp, p.fullScaleBp), p.maxShortQty, p.fullScaleBp, 'trend short target');
  }
  return clampInt(target, -p.maxShortQty, p.maxLongQty);
}

function valueTargetQty(profile: MultiMarketProfile, marketPriceYen: number, referencePriceYen: number): number {
  const p = profile.value;
  const devBp = priceDeviationBp(marketPriceYen, referencePriceYen);
  const excess = Math.abs(devBp) - p.entryBandBp;
  if (excess <= 0) return 0;
  const usedBp = Math.min(excess, p.fullScaleBp);
  if (devBp > 0) return -mulDivRoundUnsigned(usedBp, p.maxShortQty, p.fullScaleBp, 'value short target');
  return mulDivRoundUnsigned(usedBp, p.maxLongQty, p.fullScaleBp, 'value long target');
}

function riskAverseTargetQty(
  profile: MultiMarketProfile,
  metrics: MultiRiskMetrics,
  priceYen: number,
  referencePriceYen: number,
): number {
  const p = profile.riskAverse;
  const devBp = priceDeviationBp(priceYen, referencePriceYen);
  const belowBp = Math.max(0, -devBp - metrics.halfSpreadBp);
  const aboveBp = Math.max(0, devBp - metrics.halfSpreadBp);
  const buyShift = mulDivRoundUnsigned(belowBp, metrics.effectiveBidDepthShares, BP, 'riskAverse bid shift');
  const sellShift = mulDivRoundUnsigned(aboveBp, p.askDepthShares, BP, 'riskAverse ask shift');
  return clampInt(p.initialInventoryQty + buyShift - sellShift, p.minInventoryQty, p.maxInventoryQty);
}

export function backstopSupplyQty(asset: MultiStockAssetDefinition, priceYen: number, referencePriceYen: number, capPriceYen: number): number {
  const p = asset.market.backstop;
  if (priceYen >= capPriceYen) return p.hardSupplyShares;
  const devBp = priceDeviationBp(priceYen, referencePriceYen);
  if (devBp <= p.softStartBp) return 0;
  const spanBp = p.ceilingBp - p.softStartBp;
  if (spanBp <= 0) return 0;
  const usedBp = Math.min(devBp, p.ceilingBp) - p.softStartBp;
  const ratioBp = mulDivFloorUnsigned(usedBp, BP, spanBp, 'backstop soft ratio');
  return mulDivFloorUnsigned(p.softMaxShares, ratioBp * ratioBp, BP * BP, 'backstop soft supply');
}

interface PoolDemandSet {
  core: number;
  trend: number;
  value: number;
  riskAverse: number;
  backstop: number;
  total: number;
}

function demandsAtPrice(
  state: MultiGameState,
  asset: MultiStockAssetDefinition,
  priceYen: number,
  referencePriceYen: number,
): PoolDemandSet {
  const profile = asset.market;
  const market = marketOf(state, asset.id);
  const metrics = riskAverseMetrics(state, asset.id);
  const cap = capPriceForAsset(asset, referencePriceYen);
  const core = coreTargetQty(profile, market, priceYen, referencePriceYen) - market.inventories.core;
  const trend = trendTargetQty(profile, market.priceYen, referencePriceYen) - market.inventories.trend;
  const value = valueTargetQty(profile, market.priceYen, referencePriceYen) - market.inventories.value;
  const riskAverse =
    riskAverseTargetQty(profile, metrics, priceYen, referencePriceYen) - market.inventories.riskAverse;
  const supply = backstopSupplyQty(asset, priceYen, referencePriceYen, cap);
  const backstop = supply === 0 ? 0 : -supply;
  const total = safeAdd(
    safeAdd(safeAdd(safeAdd(core, trend, 'pool demand'), value, 'pool demand'), riskAverse, 'pool demand'),
    backstop,
    'pool demand',
  );
  return { core, trend, value, riskAverse, backstop, total };
}

function sideTotals(record: Record<PoolId, number>): { buys: number; sells: number } {
  let buys = 0;
  let sells = 0;
  for (const id of POOL_IDS) {
    const demand = record[id];
    if (demand > 0) buys = safeAdd(buys, demand, 'planned buys');
    if (demand < 0) sells = safeAdd(sells, -demand, 'planned sells');
  }
  return { buys, sells };
}

function allocateProRata(weights: readonly number[], target: number): number[] {
  const total = weights.reduce((sum, weight) => safeAdd(sum, weight, 'ration weights'), 0);
  if (target < 0 || target > total) throw new InvariantError('invalid ration target');
  if (target === 0) return weights.map(() => 0);
  if (target === total) return [...weights];
  let cumulative = 0;
  let allocated = 0;
  return weights.map((weight) => {
    cumulative = safeAdd(cumulative, weight, 'cumulative ration weight');
    const due = mulDivFloorUnsigned(cumulative, target, total, 'pro-rata ration');
    const grant = due - allocated;
    allocated = due;
    if (grant < 0 || grant > weight) throw new InvariantError('invalid pro-rata allocation');
    return grant;
  });
}

function fillPools(demands: PoolDemandSet): Record<PoolId, number> {
  const record: Record<PoolId, number> = {
    core: demands.core,
    trend: demands.trend,
    value: demands.value,
    riskAverse: demands.riskAverse,
    backstop: demands.backstop,
  };
  const { buys, sells } = sideTotals(record);
  const fills: Record<PoolId, number> = { core: 0, trend: 0, value: 0, riskAverse: 0, backstop: 0 };
  if (buys === 0 || sells === 0) return fills;
  if (buys === sells) return { ...record };
  const buySideRationed = buys > sells;
  const target = buySideRationed ? sells : buys;
  const rationed: PoolId[] = [];
  const weights: number[] = [];
  for (const id of POOL_IDS) {
    if (buySideRationed ? record[id] > 0 : record[id] < 0) {
      rationed.push(id);
      weights.push(Math.abs(record[id]));
    } else {
      fills[id] = record[id];
    }
  }
  const grants = allocateProRata(weights, target);
  rationed.forEach((id, index) => {
    fills[id] = record[id] > 0 ? (grants[index] ?? 0) : -(grants[index] ?? 0);
  });
  return fills;
}

function rebalanceAsset(
  state: MultiGameState,
  assetId: string,
  referencePriceYen: number,
): { priceYen: number; fills: Record<PoolId, number>; volumeQty: number } {
  const asset = scenarioAndAsset(state, assetId);
  const market = marketOf(state, assetId);
  const tick = asset.tickSizeYen;
  const cap = capPriceForAsset(asset, referencePriceYen);
  const highIndex = cap / tick;
  if (!Number.isSafeInteger(highIndex) || highIndex < 1) {
    throw new InvariantError('invalid ladder price grid');
  }
  const excessAt = (index: number): number => demandsAtPrice(state, asset, index * tick, referencePriceYen).total;
  const eCap = excessAt(highIndex);
  let pLow: number | null = null;
  if (eCap <= 0) {
    let lo = 1;
    let hi = highIndex;
    while (lo < hi) {
      const mid = lo + Math.floor((hi - lo) / 2);
      if (excessAt(mid) <= 0) hi = mid;
      else lo = mid + 1;
    }
    pLow = lo;
  }
  const candidates: number[] = [];
  if (pLow === null) candidates.push(highIndex);
  else {
    candidates.push(pLow);
    if (pLow > 1) candidates.push(pLow - 1);
  }
  let bestIndex = candidates[0] ?? highIndex;
  let bestVolume = -1;
  let bestImbalance = Number.MAX_SAFE_INTEGER;
  let bestDistance = Number.MAX_SAFE_INTEGER;
  for (const index of candidates) {
    const price = index * tick;
    const demands = demandsAtPrice(state, asset, price, referencePriceYen);
    const record: Record<PoolId, number> = {
      core: demands.core,
      trend: demands.trend,
      value: demands.value,
      riskAverse: demands.riskAverse,
      backstop: demands.backstop,
    };
    const { buys, sells } = sideTotals(record);
    const volume = Math.min(buys, sells);
    const imbalance = Math.abs(buys - sells);
    const distance = Math.abs(price - market.priceYen);
    if (
      volume > bestVolume ||
      (volume === bestVolume && imbalance < bestImbalance) ||
      (volume === bestVolume && imbalance === bestImbalance && distance < bestDistance) ||
      (volume === bestVolume && imbalance === bestImbalance && distance === bestDistance && price < bestIndex * tick)
    ) {
      bestIndex = index;
      bestVolume = volume;
      bestImbalance = imbalance;
      bestDistance = distance;
    }
  }
  const chosenPrice = bestIndex * tick;
  const finalDemands = demandsAtPrice(state, asset, chosenPrice, referencePriceYen);
  const fills = fillPools(finalDemands);
  for (const id of POOL_IDS) {
    market.inventories[id] = safeAdd(market.inventories[id], fills[id], `${id} inventory`);
  }
  market.priceYen = chosenPrice;
  const record: Record<PoolId, number> = {
    core: finalDemands.core,
    trend: finalDemands.trend,
    value: finalDemands.value,
    riskAverse: finalDemands.riskAverse,
    backstop: finalDemands.backstop,
  };
  const { buys, sells } = sideTotals(record);
  return { priceYen: chosenPrice, fills, volumeQty: Math.min(buys, sells) };
}

function addLadderOrder(
  state: MultiGameState,
  assetId: string,
  poolId: PoolId,
  side: 'buy' | 'sell',
  priceYen: number,
  qty: number,
): void {
  if (qty <= 0) return;
  const market = marketOf(state, assetId);
  const order: LadderOrder = {
    id: market.nextLadderOrderId,
    poolId,
    side,
    priceYen,
    remainingQty: qty,
  };
  market.nextLadderOrderId += 1;
  market.ladder.push(order);
}

function buildLadderForAsset(state: MultiGameState, assetId: string, referencePriceYen: number): void {
  const asset = scenarioAndAsset(state, assetId);
  const market = marketOf(state, assetId);
  market.ladder = [];
  market.nextLadderOrderId = 1;
  const tick = asset.tickSizeYen;
  const cap = capPriceForAsset(asset, referencePriceYen);
  const p0 = market.priceYen;
  const metrics = riskAverseMetrics(state, assetId);

  const quotePool = (pool: 'core' | 'riskAverse', initialInventory: number): void => {
    const targetAt = (price: number): number => pool === 'core'
      ? coreTargetQty(asset.market, market, price, referencePriceYen)
      : riskAverseTargetQty(asset.market, metrics, price, referencePriceYen);
    let previousCumulativeBuy = 0;
    for (let price = p0 - tick; price >= tick; price -= tick) {
      const cumulativeBuy = Math.max(0, targetAt(price) - initialInventory);
      const qty = cumulativeBuy - previousCumulativeBuy;
      if (qty < 0) throw new InvariantError('buy ladder is not monotone in price');
      addLadderOrder(state, assetId, pool, 'buy', price, qty);
      previousCumulativeBuy = cumulativeBuy;
    }
    let previousCumulativeSell = 0;
    for (let price = p0 + tick; price <= cap; price += tick) {
      const cumulativeSell = Math.max(0, initialInventory - targetAt(price));
      const qty = cumulativeSell - previousCumulativeSell;
      if (qty < 0) throw new InvariantError('sell ladder is not monotone in price');
      addLadderOrder(state, assetId, pool, 'sell', price, qty);
      previousCumulativeSell = cumulativeSell;
    }
  };

  quotePool('core', market.inventories.core);
  quotePool('riskAverse', market.inventories.riskAverse);

  const baseSupply = backstopSupplyQty(asset, p0, referencePriceYen, cap);
  let previousSupply = 0;
  for (let price = p0 + tick; price <= cap; price += tick) {
    const cumulativeSupply = backstopSupplyQty(asset, price, referencePriceYen, cap) - baseSupply;
    const qty = cumulativeSupply - previousSupply;
    if (qty < 0) throw new InvariantError('backstop ladder is not monotone in price');
    addLadderOrder(state, assetId, 'backstop', 'sell', price, qty);
    previousSupply = cumulativeSupply;
  }
}

function updateVolatility(state: MultiGameState, assetId: string, previousStepPrice: number): void {
  const asset = scenarioAndAsset(state, assetId);
  const market = marketOf(state, assetId);
  if (previousStepPrice <= 0) return;
  const returnBp = mulDivFloorUnsigned(
    Math.abs(market.priceYen - previousStepPrice),
    BP,
    previousStepPrice,
    'market step return',
  );
  const alpha = asset.market.volatilityAlphaBp;
  const weightedOld = market.volatilityBp * (BP - alpha);
  const weightedNew = returnBp * alpha;
  market.volatilityBp = Math.min(
    asset.market.maxVolatilityBp,
    mulDivRoundUnsigned(safeAdd(weightedOld, weightedNew, 'volatility weighted'), 1, BP, 'volatility EWMA'),
  );
}

function roundToTickNearest(priceYen: number, tick: number): number {
  return Math.max(tick, Math.round(priceYen / tick) * tick);
}

export function openInitialAssetMarket(state: MultiGameState, assetId: string): void {
  const asset = scenarioAndAsset(state, assetId);
  const market = marketOf(state, assetId);
  market.priceYen = asset.initialReferencePriceYen;
  market.volatilityBp = asset.market.initialVolatilityBp;
  buildLadderForAsset(state, assetId, asset.initialReferencePriceYen);
}

/** Close one asset's market step: reference marking, pool rebalance, one volatility update, new ladder. */
export function refreshAssetMarketAtClose(
  state: MultiGameState,
  assetId: string,
  closingTurn: number,
  currentReferencePriceYen: number,
  newReferencePriceYen: number,
): MultiEngineEvent {
  const asset = scenarioAndAsset(state, assetId);
  const market = marketOf(state, assetId);
  const previousStepPrice = market.priceYen;
  const scaled = roundToTickNearest(
    mulDivRoundUnsigned(market.priceYen, newReferencePriceYen, currentReferencePriceYen, 'reference mark'),
    asset.tickSizeYen,
  );
  market.priceYen = scaled;
  const auction = rebalanceAsset(state, assetId, newReferencePriceYen);
  updateVolatility(state, assetId, previousStepPrice);
  buildLadderForAsset(state, assetId, newReferencePriceYen);
  return {
    type: 'MarketStepRefreshed',
    turnIndex: closingTurn,
    details: {
      assetId,
      referencePriceYen: newReferencePriceYen,
      previousStepPriceYen: previousStepPrice,
      previousPriceYen: scaled,
      priceYen: auction.priceYen,
      volumeQty: auction.volumeQty,
      coreFillQty: auction.fills.core,
      trendFillQty: auction.fills.trend,
      valueFillQty: auction.fills.value,
      riskAverseFillQty: auction.fills.riskAverse,
      backstopFillQty: auction.fills.backstop,
      bidOrderCount: market.ladder.filter((order) => order.side === 'buy').length,
      askOrderCount: market.ladder.filter((order) => order.side === 'sell').length,
      volatilityBp: market.volatilityBp,
    },
  };
}

function checkMoney(state: MultiGameState, amount: number): void {
  if (amount < 0 || amount > state.scenario.limits.maxMoneyYen) {
    throw new RuleError('MONEY_LIMIT', `Amount exceeds technical money limit ${state.scenario.limits.maxMoneyYen}`);
  }
}

function checkQuantity(state: MultiGameState, qty: number): void {
  if (qty > state.scenario.limits.maxQuantity) {
    throw new RuleError('QUANTITY_LIMIT', `Position exceeds technical quantity limit ${state.scenario.limits.maxQuantity}`);
  }
}

/** Execute a marketable order for one asset against its own frozen ladder. */
export function executeAssetOrder(
  state: MultiGameState,
  assetId: string,
  side: 'buy' | 'sell',
  qty: number,
  options: { extraFeeBp?: number; forced?: boolean } = {},
): MultiLadderTradeResult {
  const asset = scenarioAndAsset(state, assetId);
  if (!Number.isSafeInteger(qty) || qty <= 0) throw new RuleError('INVALID_QUANTITY', 'qty must be a positive safe integer');
  const market = marketOf(state, assetId);
  const position = state.positions[assetId];
  if (!position) throw new InvariantError(`position is missing for ${assetId}`);
  if (side === 'sell' && qty > position.qty) {
    throw new RuleError('INSUFFICIENT_POSITION', `Cannot sell ${qty} shares of ${assetId} with only ${position.qty} owned`);
  }
  const wantedSide: 'buy' | 'sell' = side === 'buy' ? 'sell' : 'buy';
  const candidates = market.ladder
    .filter((order) => order.side === wantedSide && order.remainingQty > 0)
    .sort((a, b) => {
      if (a.priceYen !== b.priceYen) return side === 'buy' ? a.priceYen - b.priceYen : b.priceYen - a.priceYen;
      return a.id - b.id;
    });
  let remaining = qty;
  let grossYen = 0;
  let lastPrice = market.priceYen;
  for (const order of candidates) {
    if (remaining === 0) break;
    const take = Math.min(remaining, order.remainingQty);
    if (take <= 0) continue;
    order.remainingQty -= take;
    remaining -= take;
    grossYen = safeAdd(grossYen, safeMul(take, order.priceYen, 'tier gross'), 'order gross');
    lastPrice = order.priceYen;
    if (order.side === 'sell') {
      market.inventories[order.poolId] = safeSub(market.inventories[order.poolId], take, 'pool inventory after sale');
    } else {
      market.inventories[order.poolId] = safeAdd(market.inventories[order.poolId], take, 'pool inventory after purchase');
    }
  }
  const filledQty = qty - remaining;
  market.ladder = market.ladder.filter((order) => order.remainingQty > 0);
  if (filledQty === 0) {
    return {
      assetId,
      requestedQty: qty,
      filledQty: 0,
      averagePriceYen: market.priceYen,
      finalPriceYen: market.priceYen,
      grossYen: 0,
      commissionYen: 0,
      taxYen: 0,
      netCashYen: 0,
      realizedPnlYen: 0,
      event: null,
    };
  }
  market.priceYen = lastPrice;
  const averagePriceYen = mulDivRoundUnsigned(grossYen, 1, filledQty, 'average execution price');
  const fees = state.scenario.fees;
  let commissionYen = 0;
  let taxYen = 0;
  let netCashYen = 0;
  let realizedPnlYen = 0;

  if (side === 'buy') {
    commissionYen = mulDivCeilUnsigned(grossYen, fees.buyCommissionBp, BP, 'buy commission');
    const totalCost = safeAdd(grossYen, commissionYen, 'buy total cost');
    if (state.cashYen < totalCost) throw new RuleError('INSUFFICIENT_CASH', 'Not enough cash for the filled buy quantity');
    checkMoney(state, totalCost);
    state.cashYen = safeSub(state.cashYen, totalCost, 'cash after buy');
    const newQty = safeAdd(position.qty, filledQty, 'position after buy');
    checkQuantity(state, newQty);
    const newCost = safeAdd(position.costYen, totalCost, 'cost basis after buy');
    checkMoney(state, newCost);
    position.qty = newQty;
    position.costYen = newCost;
    netCashYen = -totalCost;
  } else {
    commissionYen = mulDivCeilUnsigned(grossYen, fees.sellCommissionBp, BP, 'sell commission');
    taxYen = mulDivCeilUnsigned(grossYen, fees.sellTaxBp, BP, 'sell tax');
    const extraFeeBp = options.extraFeeBp ?? 0;
    const extraFeeYen = extraFeeBp > 0 ? mulDivCeilUnsigned(grossYen, extraFeeBp, BP, 'forced sale fee') : 0;
    const charges = safeAdd(safeAdd(commissionYen, taxYen, 'sale charges'), extraFeeYen, 'sale total charges');
    netCashYen = Math.max(0, grossYen - charges);
    const cashAfter = safeAdd(state.cashYen, netCashYen, 'cash after sale');
    checkMoney(state, cashAfter);
    const qtyBefore = position.qty;
    const costBefore = position.costYen;
    const costRemoved = filledQty === qtyBefore
      ? costBefore
      : mulDivRoundUnsigned(costBefore, filledQty, qtyBefore, 'cost basis removed');
    const qtyAfter = qtyBefore - filledQty;
    const costAfter = qtyAfter === 0 ? 0 : costBefore - costRemoved;
    if (costAfter < 0) throw new InvariantError('negative cost basis after sale');
    realizedPnlYen = netCashYen - costRemoved;
    state.cashYen = cashAfter;
    position.qty = qtyAfter;
    position.costYen = costAfter;
  }
  const event: MultiEngineEvent = {
    type: 'TradeFilled',
    turnIndex: state.turnIndex,
    details: {
      assetId,
      side,
      qty: filledQty,
      averagePriceYen,
      finalPriceYen: lastPrice,
      grossYen,
      commissionYen,
      taxYen,
      netCashYen,
      realizedPnlYen,
      forced: Boolean(options.forced),
    },
  };
  return {
    assetId,
    requestedQty: qty,
    filledQty,
    averagePriceYen,
    finalPriceYen: lastPrice,
    grossYen,
    commissionYen,
    taxYen,
    netCashYen,
    realizedPnlYen,
    event,
  };
}

export function assetLadderTotals(state: MultiGameState, assetId: string): { bidQty: number; askQty: number } {
  const market = marketOf(state, assetId);
  let bidQty = 0;
  let askQty = 0;
  for (const order of market.ladder) {
    if (order.side === 'buy') bidQty = safeAdd(bidQty, order.remainingQty, 'bid ladder qty');
    else askQty = safeAdd(askQty, order.remainingQty, 'ask ladder qty');
  }
  return { bidQty, askQty };
}

export function currentReferencePriceForTurn(
  state: MultiGameState,
  assetId: string,
  turnIndex: number,
): number {
  const asset = scenarioAndAsset(state, assetId);
  if (turnIndex === 0) return asset.initialReferencePriceYen;
  if (turnIndex >= asset.referenceClosesYen.length) return asset.referenceClosesYen[asset.referenceClosesYen.length - 1]!;
  // During the decision/close of turn t (t >= 1), the last completed close is t-1.
  return asset.referenceClosesYen[turnIndex - 1]!;
}

export function currentReferencePrice(state: MultiGameState, assetId: string): number {
  return currentReferencePriceForTurn(state, assetId, state.turnIndex);
}

// Keep this helper local to the module for tests; it mirrors the Phase 1 formula
// for the single asset's pool inventory conservation check.
export function externalInventoryTotal(state: MultiGameState, assetId: string): number {
  const market = marketOf(state, assetId);
  return POOL_IDS.reduce((sum, id) => safeAdd(sum, market.inventories[id], 'external inventory'), 0);
}

export { POOL_IDS };
