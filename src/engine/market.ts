import { InvariantError, RuleError } from './errors';
import {
  BP,
  clampInt,
  mulDivCeilUnsigned,
  mulDivFloorUnsigned,
  mulDivRoundSigned,
  mulDivRoundUnsigned,
  mulDivTruncSigned,
  priceDeviationBp,
  requireNonNegativePrice,
  safeAdd,
  safeMul,
  safeSub,
} from './math';
import type { EngineEvent, GameState, LadderOrder, Phase1Config, PoolDemands, PoolId } from './types';

export interface RiskAverseMetrics {
  concentrationBp: number;
  volatilityBp: number;
  halfSpreadBp: number;
  bidDepthFactorBp: number;
  effectiveBidDepthShares: number;
}

export interface MarketStepRefresh {
  previousPriceYen: number;
  priceYen: number;
  referencePriceYen: number;
  capPriceYen: number;
  volumeQty: number;
  poolFills: Record<PoolId, number>;
  event: EngineEvent;
}

export interface LadderTradeParams {
  side: 'buy' | 'sell';
  qty: number;
  mode: 'normal' | 'forced';
}

export interface LadderTradeResult {
  requestedQty: number;
  filledQty: number;
  averagePriceYen: number;
  finalPriceYen: number;
  grossYen: number;
  commissionYen: number;
  taxYen: number;
  forcedFeeYen: number;
  netCashYen: number;
  realizedPnlYen: number;
  tradeEvent: EngineEvent | null;
}

const POOL_IDS: readonly PoolId[] = ['core', 'trend', 'value', 'riskAverse', 'backstop'];

function assertValidPrice(price: number): void {
  requireNonNegativePrice(price, 'market price');
  if (price < 1) throw new RuleError('INVALID_PRICE', 'market price must be at least 1 yen');
}

export function referencePriceForMonth(config: Phase1Config, monthIndex: number): number {
  const prices = config.asset.referencePrices;
  const index = Math.min(Math.max(monthIndex, 0), prices.length - 1);
  const price = prices[index];
  if (price === undefined) throw new InvariantError('reference price path is empty');
  return price;
}

export function currentReferencePrice(state: GameState): number {
  return referencePriceForMonth(state.config, state.monthIndex);
}

export function capPriceForReference(config: Phase1Config, referencePriceYen: number): number {
  assertValidPrice(referencePriceYen);
  return Math.max(
    config.asset.tickSizeYen,
    mulDivFloorUnsigned(referencePriceYen, BP + config.market.backstop.ceilingBp, BP, 'backstop cap'),
  );
}

export function playerConcentrationBp(state: GameState): number {
  const concentration = mulDivFloorUnsigned(state.position.qty, BP, state.config.asset.totalFloatQty, 'player concentration');
  return Math.min(BP, concentration);
}

export function riskAverseMetrics(state: GameState): RiskAverseMetrics {
  const p = state.config.market.riskAverse;
  const concentrationBp = playerConcentrationBp(state);
  const volatilityBp = state.market.volatilityBp;

  const spreadAdd =
    mulDivFloorUnsigned(concentrationBp, p.concentrationSpreadBp, BP, 'concentration spread') +
    mulDivFloorUnsigned(volatilityBp, p.volatilitySpreadBp, BP, 'volatility spread');
  const halfSpreadBp = Math.min(p.maxHalfSpreadBp, safeAdd(p.halfSpreadBp, spreadAdd, 'half spread'));

  const reduction =
    mulDivFloorUnsigned(concentrationBp, p.bidDepthConcentrationWeightBp, BP, 'concentration depth reduction') +
    mulDivFloorUnsigned(volatilityBp, p.bidDepthVolatilityWeightBp, BP, 'volatility depth reduction');
  const bidDepthFactorBp = Math.max(p.minBidDepthFactorBp, BP - reduction);
  const effectiveBidDepthShares = mulDivFloorUnsigned(p.bidDepthShares, bidDepthFactorBp, BP, 'effective bid depth');
  return { concentrationBp, volatilityBp, halfSpreadBp, bidDepthFactorBp, effectiveBidDepthShares };
}

function coreTargetQty(state: GameState, priceYen: number, referencePriceYen: number): number {
  const c = state.config.market.core;
  const devBp = priceDeviationBp(priceYen, referencePriceYen);
  const shift = mulDivRoundSigned(devBp, c.depthShares, BP, 'core target shift');
  return clampInt(c.initialInventoryQty - shift, c.minInventoryQty, c.maxInventoryQty);
}

function trendTargetQty(state: GameState, referencePriceYen: number): number {
  const p = state.config.market.trend;
  const startDeviationBp = priceDeviationBp(state.market.priceYen, referencePriceYen);
  let target = 0;
  if (startDeviationBp > 0) {
    target = mulDivRoundUnsigned(Math.min(startDeviationBp, p.fullScaleBp), p.maxLongQty, p.fullScaleBp, 'trend long target');
  } else if (startDeviationBp < 0) {
    target = -mulDivRoundUnsigned(Math.min(-startDeviationBp, p.fullScaleBp), p.maxShortQty, p.fullScaleBp, 'trend short target');
  }
  return clampInt(target, -p.maxShortQty, p.maxLongQty);
}

function valueTargetQty(state: GameState, referencePriceYen: number): number {
  const p = state.config.market.value;
  const startDeviationBp = priceDeviationBp(state.market.priceYen, referencePriceYen);
  const excess = Math.abs(startDeviationBp) - p.entryBandBp;
  if (excess <= 0) return 0;
  const usedBp = Math.min(excess, p.fullScaleBp);
  if (startDeviationBp > 0) {
    return -mulDivRoundUnsigned(usedBp, p.maxShortQty, p.fullScaleBp, 'value short target');
  }
  return mulDivRoundUnsigned(usedBp, p.maxLongQty, p.fullScaleBp, 'value long target');
}

function riskAverseTargetQty(
  state: GameState,
  priceYen: number,
  referencePriceYen: number,
  metrics: RiskAverseMetrics,
): number {
  const p = state.config.market.riskAverse;
  const devBp = priceDeviationBp(priceYen, referencePriceYen);
  const belowBp = Math.max(0, -devBp - metrics.halfSpreadBp);
  const aboveBp = Math.max(0, devBp - metrics.halfSpreadBp);
  const buyShift = mulDivRoundUnsigned(belowBp, metrics.effectiveBidDepthShares, BP, 'riskAverse bid shift');
  const sellShift = mulDivRoundUnsigned(aboveBp, p.askDepthShares, BP, 'riskAverse ask shift');
  return clampInt(p.initialInventoryQty + buyShift - sellShift, p.minInventoryQty, p.maxInventoryQty);
}

function backstopSupplyQty(state: GameState, priceYen: number, referencePriceYen: number, capPriceYen: number): number {
  const p = state.config.market.backstop;
  if (priceYen >= capPriceYen) return p.hardSupplyShares;
  const devBp = priceDeviationBp(priceYen, referencePriceYen);
  if (devBp <= p.softStartBp) return 0;
  const spanBp = p.ceilingBp - p.softStartBp;
  if (spanBp <= 0) return 0;
  const usedBp = Math.min(devBp, p.ceilingBp) - p.softStartBp;
  const ratioBp = mulDivFloorUnsigned(usedBp, BP, spanBp, 'backstop soft ratio');
  return mulDivFloorUnsigned(p.softMaxShares, ratioBp * ratioBp, BP * BP, 'backstop soft supply');
}

/**
 * Net demand of each external pool at a candidate price, for the autonomous
 * boundary call auction. It is not used to reprice the ladder on each player
 * order. Positive = wants to buy shares, negative = wants to sell shares.
 */
export function computePoolDemandsAtPrice(state: GameState, priceYen: number, referencePriceYen: number): PoolDemands {
  assertValidPrice(priceYen);
  const config = state.config;
  const inventories = state.market.inventories;
  const metrics = riskAverseMetrics(state);
  const core = coreTargetQty(state, priceYen, referencePriceYen) - inventories.core;
  const trend = trendTargetQty(state, referencePriceYen) - inventories.trend;
  const value = valueTargetQty(state, referencePriceYen) - inventories.value;
  const riskAverse = riskAverseTargetQty(state, priceYen, referencePriceYen, metrics) - inventories.riskAverse;
  const capPrice = capPriceForReference(config, referencePriceYen);
  const backstopSupply = backstopSupplyQty(state, priceYen, referencePriceYen, capPrice);
  const backstop = backstopSupply === 0 ? 0 : -backstopSupply;
  const total = safeAdd(safeAdd(safeAdd(core, trend, 'pool demand'), value, 'pool demand'), riskAverse, 'pool demand');
  return { core, trend, value, riskAverse, backstop, player: 0, total: safeAdd(total, backstop, 'pool demand') };
}

export function poolDemandsAtCurrentReference(state: GameState, priceYen: number): PoolDemands {
  return computePoolDemandsAtPrice(state, priceYen, currentReferencePrice(state));
}

export function projectPoolDemandsAtPrice(state: GameState, priceYen: number): PoolDemands {
  return poolDemandsAtCurrentReference(state, priceYen);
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

function fillPoolsFromDemands(demands: Record<PoolId, number>): Record<PoolId, number> {
  const { buys, sells } = sideTotals(demands);
  const fills: Record<PoolId, number> = { core: 0, trend: 0, value: 0, riskAverse: 0, backstop: 0 };
  if (buys === 0 || sells === 0) return fills;
  if (buys === sells) {
    for (const id of POOL_IDS) fills[id] = demands[id];
    return fills;
  }
  const buySideRationed = buys > sells;
  const target = buySideRationed ? sells : buys;
  const rationed: PoolId[] = [];
  const weights: number[] = [];
  for (const id of POOL_IDS) {
    if (buySideRationed ? demands[id] > 0 : demands[id] < 0) {
      rationed.push(id);
      weights.push(Math.abs(demands[id]));
    } else {
      fills[id] = demands[id];
    }
  }
  const grants = allocateProRata(weights, target);
  rationed.forEach((id, index) => {
    fills[id] = demands[id] > 0 ? (grants[index] ?? 0) : -(grants[index] ?? 0);
  });
  return fills;
}

/** Pool-only call auction at a market-step boundary. The player never enters this auction directly. */
function rebalancePools(
  state: GameState,
  referencePriceYen: number,
  capPriceYen: number,
): { priceYen: number; fills: Record<PoolId, number>; volumeQty: number } {
  const excessAt = (price: number): number => computePoolDemandsAtPrice(state, price, referencePriceYen).total;
  const eCap = excessAt(capPriceYen);
  let pLow: number | null = null;
  if (eCap <= 0) {
    let lo = 1;
    let hi = capPriceYen;
    while (lo < hi) {
      const mid = lo + Math.floor((hi - lo) / 2);
      if (excessAt(mid) <= 0) hi = mid;
      else lo = mid + 1;
    }
    pLow = lo;
  }
  const candidates: number[] = [];
  if (pLow === null) {
    candidates.push(capPriceYen);
  } else {
    candidates.push(pLow);
    if (pLow > 1) candidates.push(pLow - 1);
  }

  let bestPrice = candidates[0] ?? capPriceYen;
  let bestVolume = -1;
  let bestImbalance = Number.MAX_SAFE_INTEGER;
  let bestDistance = Number.MAX_SAFE_INTEGER;
  for (const price of candidates) {
    const poolDemands = computePoolDemandsAtPrice(state, price, referencePriceYen);
    const demands: Record<PoolId, number> = {
      core: poolDemands.core,
      trend: poolDemands.trend,
      value: poolDemands.value,
      riskAverse: poolDemands.riskAverse,
      backstop: poolDemands.backstop,
    };
    const { buys, sells } = sideTotals(demands);
    const volume = Math.min(buys, sells);
    const imbalance = Math.abs(buys - sells);
    const distance = Math.abs(price - state.market.priceYen);
    if (
      volume > bestVolume ||
      (volume === bestVolume && imbalance < bestImbalance) ||
      (volume === bestVolume && imbalance === bestImbalance && distance < bestDistance) ||
      (volume === bestVolume && imbalance === bestImbalance && distance === bestDistance && price < bestPrice)
    ) {
      bestPrice = price;
      bestVolume = volume;
      bestImbalance = imbalance;
      bestDistance = distance;
    }
  }

  const finalDemands = computePoolDemandsAtPrice(state, bestPrice, referencePriceYen);
  const demands: Record<PoolId, number> = {
    core: finalDemands.core,
    trend: finalDemands.trend,
    value: finalDemands.value,
    riskAverse: finalDemands.riskAverse,
    backstop: finalDemands.backstop,
  };
  const fills = fillPoolsFromDemands(demands);
  for (const id of POOL_IDS) {
    state.market.inventories[id] = safeAdd(state.market.inventories[id], fills[id], `${id} inventory`);
  }
  state.market.priceYen = bestPrice;
  const { buys, sells } = sideTotals(demands);
  return { priceYen: bestPrice, fills, volumeQty: Math.min(buys, sells) };
}

function addLadderOrder(state: GameState, poolId: PoolId, side: 'buy' | 'sell', priceYen: number, qty: number): void {
  if (qty <= 0) return;
  const order: LadderOrder = {
    id: state.market.nextLadderOrderId,
    poolId,
    side,
    priceYen,
    remainingQty: qty,
  };
  state.market.nextLadderOrderId += 1;
  state.market.ladder.push(order);
}

/**
 * Freeze the current step's liquidity ladder from pool target curves.
 *
 * Core and risk-averse submit marginal buy orders below the opening price and
 * sell orders above it. Backstop adds only sell orders above its soft start,
 * with an effectively unlimited final tier at the hard cap. Trend and value
 * execute their autonomous trades in the boundary call auction, then wait for
 * the next boundary; they do not reprice inside a step.
 */
function buildLadder(state: GameState, referencePriceYen: number): void {
  state.market.ladder = [];
  state.market.nextLadderOrderId = 1;
  const config = state.config;
  const cap = capPriceForReference(config, referencePriceYen);
  const p0 = state.market.priceYen;
  const metrics = riskAverseMetrics(state);

  const quotePool = (pool: 'core' | 'riskAverse', initialInventory: number): void => {
    const targetAt = (price: number): number => pool === 'core'
      ? coreTargetQty(state, price, referencePriceYen)
      : riskAverseTargetQty(state, price, referencePriceYen, metrics);

    let previousCumulativeBuy = 0;
    for (let price = p0 - 1; price >= 1; price -= 1) {
      const target = targetAt(price);
      const cumulativeBuy = Math.max(0, target - initialInventory);
      const qty = cumulativeBuy - previousCumulativeBuy;
      if (qty < 0) throw new InvariantError('buy ladder is not monotone in price');
      addLadderOrder(state, pool, 'buy', price, qty);
      previousCumulativeBuy = cumulativeBuy;
    }

    let previousCumulativeSell = 0;
    for (let price = p0 + 1; price <= cap; price += 1) {
      const target = targetAt(price);
      const cumulativeSell = Math.max(0, initialInventory - target);
      const qty = cumulativeSell - previousCumulativeSell;
      if (qty < 0) throw new InvariantError('sell ladder is not monotone in price');
      addLadderOrder(state, pool, 'sell', price, qty);
      previousCumulativeSell = cumulativeSell;
    }
  };

  quotePool('core', state.market.inventories.core);
  quotePool('riskAverse', state.market.inventories.riskAverse);

  const baseSupply = backstopSupplyQty(state, p0, referencePriceYen, cap);
  let previousBackstopSupply = 0;
  for (let price = p0 + 1; price <= cap; price += 1) {
    const cumulativeSupply = backstopSupplyQty(state, price, referencePriceYen, cap) - baseSupply;
    const qty = cumulativeSupply - previousBackstopSupply;
    if (qty < 0) throw new InvariantError('backstop ladder is not monotone in price');
    addLadderOrder(state, 'backstop', 'sell', price, qty);
    previousBackstopSupply = cumulativeSupply;
  }
}

function updateStepVolatility(state: GameState, previousStepPrice: number): void {
  const config = state.config;
  if (previousStepPrice <= 0) return;
  const returnBp = mulDivFloorUnsigned(
    Math.abs(state.market.priceYen - previousStepPrice),
    BP,
    previousStepPrice,
    'market step return',
  );
  const alpha = config.market.volatilityAlphaBp;
  const weightedOld = state.market.volatilityBp * (BP - alpha);
  const weightedNew = returnBp * alpha;
  const nextVolatility = mulDivRoundUnsigned(
    safeAdd(weightedOld, weightedNew, 'volatility weighted'),
    1,
    BP,
    'volatility EWMA',
  );
  state.market.volatilityBp = Math.min(config.market.maxVolatilityBp, nextVolatility);
}

/** Build the first month's frozen ladder without running a boundary trade. */
export function openInitialMarketStep(state: GameState, referencePriceYen: number): void {
  state.market.priceYen = referencePriceYen;
  buildLadder(state, referencePriceYen);
}

/**
 * Month-end market boundary: apply already-done reference marking by the
 * caller, rebalance autonomous pools once, update step volatility once, then
 * freeze a new ladder for the closing workout and the following month.
 */
export function refreshMarketStep(
  state: GameState,
  referencePriceYen: number,
  previousStepPriceYen: number,
): MarketStepRefresh {
  const config = state.config;
  assertValidPrice(referencePriceYen);
  const previousPriceYen = state.market.priceYen;
  const cap = capPriceForReference(config, referencePriceYen);
  const auction = rebalancePools(state, referencePriceYen, cap);
  updateStepVolatility(state, previousStepPriceYen);
  buildLadder(state, referencePriceYen);
  const bids = state.market.ladder.filter((order) => order.side === 'buy').length;
  const asks = state.market.ladder.filter((order) => order.side === 'sell').length;
  const event: EngineEvent = {
    type: 'MarketStepRefreshed',
    monthIndex: state.monthIndex,
    details: {
      previousStepPriceYen,
      previousPriceYen,
      referencePriceYen,
      priceYen: auction.priceYen,
      capPriceYen: cap,
      volumeQty: auction.volumeQty,
      coreFillQty: auction.fills.core,
      trendFillQty: auction.fills.trend,
      valueFillQty: auction.fills.value,
      riskAverseFillQty: auction.fills.riskAverse,
      backstopFillQty: auction.fills.backstop,
      bidOrderCount: bids,
      askOrderCount: asks,
      volatilityBp: state.market.volatilityBp,
    },
  };
  return {
    previousPriceYen,
    priceYen: auction.priceYen,
    referencePriceYen,
    capPriceYen: cap,
    volumeQty: auction.volumeQty,
    poolFills: auction.fills,
    event,
  };
}

function assertQuantityWithinPosition(state: GameState, qty: number): void {
  if (qty > state.position.qty) {
    throw new RuleError('INSUFFICIENT_POSITION', `Cannot sell ${qty} shares with only ${state.position.qty} owned`);
  }
}

function checkMoneyLimit(state: GameState, amount: number): void {
  if (amount < 0 || amount > state.config.limits.maxMoneyYen) {
    throw new RuleError('MONEY_LIMIT', `Amount exceeds the technical limit ${state.config.limits.maxMoneyYen}`);
  }
}

function checkQuantityLimit(state: GameState, qty: number): void {
  if (qty > state.config.limits.maxQuantity) {
    throw new RuleError('QUANTITY_LIMIT', `Position quantity exceeds the technical limit ${state.config.limits.maxQuantity}`);
  }
}

/**
 * Execute one marketable order by consuming the frozen ladder tier by tier.
 * A single large order and many small orders that together consume the same
 * tiers have the same gross cash flow and final mark. Fees are charged per
 * command and rounded up, so splitting can never lower total transaction cost.
 */
export function executeLadderTrade(state: GameState, params: LadderTradeParams): LadderTradeResult {
  const { side, qty, mode } = params;
  if (!Number.isSafeInteger(qty) || qty <= 0) throw new RuleError('INVALID_QUANTITY', 'qty must be a positive safe integer');
  if (mode === 'forced' && side !== 'sell') throw new InvariantError('forced mode is sell-only');
  if (side === 'sell') assertQuantityWithinPosition(state, qty);
  if (state.market.ladder.length === 0) {
    return {
      requestedQty: qty,
      filledQty: 0,
      averagePriceYen: state.market.priceYen,
      finalPriceYen: state.market.priceYen,
      grossYen: 0,
      commissionYen: 0,
      taxYen: 0,
      forcedFeeYen: 0,
      netCashYen: 0,
      realizedPnlYen: 0,
      tradeEvent: null,
    };
  }

  const wantedSide: 'buy' | 'sell' = side === 'buy' ? 'sell' : 'buy';
  const candidates = state.market.ladder
    .filter((order) => order.side === wantedSide && order.remainingQty > 0)
    .sort((a, b) => {
      if (a.priceYen !== b.priceYen) {
        return side === 'buy' ? a.priceYen - b.priceYen : b.priceYen - a.priceYen;
      }
      return a.id - b.id;
    });

  let remainingToFill = qty;
  let grossYen = 0;
  let lastPrice = state.market.priceYen;
  const config = state.config;
  const monthIndex = state.monthIndex;

  for (const order of candidates) {
    if (remainingToFill === 0) break;
    const take = Math.min(remainingToFill, order.remainingQty);
    if (take <= 0) continue;
    order.remainingQty -= take;
    remainingToFill -= take;
    grossYen = safeAdd(grossYen, safeMul(take, order.priceYen, 'tier gross'), 'order gross');
    lastPrice = order.priceYen;
    if (order.side === 'sell') {
      // A pool sell order fills: the pool's inventory falls.
      state.market.inventories[order.poolId] = safeSub(
        state.market.inventories[order.poolId],
        take,
        'pool inventory after sale',
      );
    } else {
      // A pool buy order fills: the pool's inventory rises.
      state.market.inventories[order.poolId] = safeAdd(
        state.market.inventories[order.poolId],
        take,
        'pool inventory after purchase',
      );
    }
  }

  const filledQty = qty - remainingToFill;
  state.market.ladder = state.market.ladder.filter((order) => order.remainingQty > 0);
  if (filledQty === 0) {
    return {
      requestedQty: qty,
      filledQty: 0,
      averagePriceYen: state.market.priceYen,
      finalPriceYen: state.market.priceYen,
      grossYen: 0,
      commissionYen: 0,
      taxYen: 0,
      forcedFeeYen: 0,
      netCashYen: 0,
      realizedPnlYen: 0,
      tradeEvent: null,
    };
  }

  state.market.priceYen = lastPrice;
  const averagePriceYen = mulDivRoundUnsigned(grossYen, 1, filledQty, 'average execution price');
  let commissionYen = 0;
  let taxYen = 0;
  let forcedFeeYen = 0;
  let netCashYen = 0;
  let realizedPnlYen = 0;

  if (side === 'buy') {
    commissionYen = mulDivCeilUnsigned(grossYen, config.fees.buyCommissionBp, BP, 'buy commission');
    const totalCost = safeAdd(grossYen, commissionYen, 'buy total cost');
    if (state.cashYen < totalCost) {
      throw new RuleError('INSUFFICIENT_CASH', 'Not enough cash for the filled buy quantity');
    }
    checkMoneyLimit(state, totalCost);
    state.cashYen = safeSub(state.cashYen, totalCost, 'cash after buy');
    const newQty = safeAdd(state.position.qty, filledQty, 'position after buy');
    checkQuantityLimit(state, newQty);
    const newCost = safeAdd(state.position.costYen, totalCost, 'cost basis after buy');
    checkMoneyLimit(state, newCost);
    state.position.qty = newQty;
    state.position.costYen = newCost;
    netCashYen = -totalCost;
  } else {
    commissionYen = mulDivCeilUnsigned(grossYen, config.fees.sellCommissionBp, BP, 'sell commission');
    taxYen = mulDivCeilUnsigned(grossYen, config.fees.sellTaxBp, BP, 'sell tax');
    forcedFeeYen = mode === 'forced'
      ? mulDivCeilUnsigned(grossYen, config.settlement.forcedSaleFeeBp, BP, 'forced sale fee')
      : 0;
    const charges = safeAdd(safeAdd(commissionYen, taxYen, 'sale charges'), forcedFeeYen, 'sale charges');
    netCashYen = Math.max(0, grossYen - charges);
    const cashAfter = safeAdd(state.cashYen, netCashYen, 'cash after sale');
    checkMoneyLimit(state, cashAfter);
    const qtyBefore = state.position.qty;
    const costBefore = state.position.costYen;
    const costRemoved = filledQty === qtyBefore
      ? costBefore
      : mulDivRoundUnsigned(costBefore, filledQty, qtyBefore, 'cost basis removed');
    const qtyAfter = qtyBefore - filledQty;
    const costAfter = qtyAfter === 0 ? 0 : costBefore - costRemoved;
    if (costAfter < 0) throw new InvariantError('negative cost basis after sale');
    realizedPnlYen = netCashYen - costRemoved;
    state.cashYen = cashAfter;
    state.position.qty = qtyAfter;
    state.position.costYen = costAfter;
  }

  const tradeEvent: EngineEvent = {
    type: mode === 'forced' ? 'ForcedSaleFilled' : 'TradeFilled',
    monthIndex,
    details: {
      side,
      qty: filledQty,
      priceYen: averagePriceYen,
      averagePriceYen,
      finalPriceYen: lastPrice,
      grossYen,
      commissionYen,
      taxYen,
      forcedFeeYen,
      netCashYen,
      realizedPnlYen,
    },
  };
  return {
    requestedQty: qty,
    filledQty,
    averagePriceYen,
    finalPriceYen: lastPrice,
    grossYen,
    commissionYen,
    taxYen,
    forcedFeeYen,
    netCashYen,
    realizedPnlYen,
    tradeEvent,
  };
}

export function currentLadderTotals(state: GameState): { bidQty: number; askQty: number } {
  let bidQty = 0;
  let askQty = 0;
  for (const order of state.market.ladder) {
    if (order.side === 'buy') bidQty = safeAdd(bidQty, order.remainingQty, 'bid ladder qty');
    else askQty = safeAdd(askQty, order.remainingQty, 'ask ladder qty');
  }
  return { bidQty, askQty };
}

export function externalInventoryTotal(state: GameState): number {
  return POOL_IDS.reduce((sum, id) => safeAdd(sum, state.market.inventories[id], 'external inventory'), 0);
}

export { POOL_IDS };
