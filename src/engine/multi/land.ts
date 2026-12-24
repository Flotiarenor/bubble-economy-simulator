import { InvariantError, RuleError } from '../errors';
import { BP, clampInt, mulDivCeilUnsigned, safeAdd, safeSub } from '../math';
import type {
  MultiEngineEvent,
  MultiGameState,
  MultiLandParcelDefinition,
} from './types';

export interface MultiLandSaleQuote {
  parcelId: string;
  marketValueYen: number;
  slippageBp: number;
  slippageYen: number;
  grossAfterSlippageYen: number;
  taxYen: number;
  forcedFeeYen: number;
  netProceedsYen: number;
}

export function landDefinition(state: MultiGameState, parcelId: string): MultiLandParcelDefinition {
  const def = state.scenario.landParcels.find((item) => item.id === parcelId);
  if (!def) throw new RuleError('UNKNOWN_LAND', `Unknown land parcel ${parcelId}`);
  return def;
}

export function currentLandReferenceValue(state: MultiGameState, parcelId: string): number {
  const def = landDefinition(state, parcelId);
  if (state.turnIndex === 0) return def.initialValueYen;
  if (state.turnIndex >= def.referenceValuesYen.length) {
    return def.referenceValuesYen[def.referenceValuesYen.length - 1]!;
  }
  return def.referenceValuesYen[state.turnIndex - 1]!;
}

export function quoteLandSale(
  state: MultiGameState,
  parcelId: string,
  options: { forced?: boolean } = {},
): MultiLandSaleQuote {
  const def = landDefinition(state, parcelId);
  const parcel = state.land[parcelId];
  if (!parcel) throw new InvariantError(`missing land state for ${parcelId}`);
  const policyTurn = Math.min(state.turnIndex, state.scenario.turns - 1);
  const policy = state.scenario.policyByTurn[policyTurn];
  const stressSlippageBp = policy?.landStressSlippageBp ?? 0;
  const rawSlippageBp = safeAdd(def.baseSellSlippageBp, stressSlippageBp, 'land sell slippage');
  const slippageBp = clampInt(rawSlippageBp, def.baseSellSlippageBp, def.maxSellSlippageBp);
  const marketValueYen = parcel.marketValueYen;
  const slippageYen = mulDivCeilUnsigned(marketValueYen, slippageBp, BP, 'land slippage');
  const grossAfterSlippageYen = Math.max(0, marketValueYen - slippageYen);
  const taxYen = mulDivCeilUnsigned(grossAfterSlippageYen, state.scenario.fees.sellTaxBp, BP, 'land sell tax');
  const forcedFeeBp = options.forced ? state.scenario.credit.forcedSaleFeeBp : 0;
  const forcedFeeYen = mulDivCeilUnsigned(grossAfterSlippageYen, forcedFeeBp, BP, 'land forced sale fee');
  const charges = safeAdd(taxYen, forcedFeeYen, 'land sale charges');
  const netProceedsYen = Math.max(0, grossAfterSlippageYen - charges);
  return {
    parcelId,
    marketValueYen,
    slippageBp,
    slippageYen,
    grossAfterSlippageYen,
    taxYen,
    forcedFeeYen,
    netProceedsYen,
  };
}

export function buyLandParcel(state: MultiGameState, parcelId: string): MultiEngineEvent {
  const def = landDefinition(state, parcelId);
  const parcel = state.land[parcelId];
  if (!parcel) throw new InvariantError(`missing land state for ${parcelId}`);
  if (parcel.owned) {
    throw new RuleError('LAND_ALREADY_OWNED', `Land parcel ${parcelId} is already owned`);
  }
  const priceYen = parcel.marketValueYen;
  if (state.cashYen < priceYen) {
    throw new RuleError('INSUFFICIENT_CASH', `Not enough cash to buy ${def.name}`);
  }
  state.cashYen = safeSub(state.cashYen, priceYen, 'cash after buying land');
  parcel.owned = true;
  parcel.costYen = priceYen;
  return {
    type: 'LandPurchased',
    turnIndex: state.turnIndex,
    details: {
      parcelId,
      name: def.name,
      priceYen,
      cashAfterYen: state.cashYen,
    },
  };
}

export function sellLandParcel(
  state: MultiGameState,
  parcelId: string,
  options: { forced?: boolean; viaService?: string } = {},
): { quote: MultiLandSaleQuote; realizedPnlYen: number; event: MultiEngineEvent } {
  const def = landDefinition(state, parcelId);
  const parcel = state.land[parcelId];
  if (!parcel) throw new InvariantError(`missing land state for ${parcelId}`);
  if (!parcel.owned) {
    throw new RuleError('LAND_NOT_OWNED', `Land parcel ${parcelId} is not owned`);
  }
  const quote = quoteLandSale(state, parcelId, { forced: Boolean(options.forced) });
  const costBefore = parcel.costYen;
  const cashAfter = safeAdd(state.cashYen, quote.netProceedsYen, 'cash after selling land');
  if (cashAfter > state.scenario.limits.maxMoneyYen) {
    throw new RuleError('MONEY_LIMIT', 'Cash exceeds technical money limit');
  }
  state.cashYen = cashAfter;
  parcel.owned = false;
  parcel.costYen = 0;
  const realizedPnlYen = quote.netProceedsYen - costBefore;
  const event: MultiEngineEvent = {
    type: options.forced ? 'LandForcedSold' : 'LandSold',
    turnIndex: state.turnIndex,
    details: {
      parcelId,
      name: def.name,
      marketValueYen: quote.marketValueYen,
      slippageBp: quote.slippageBp,
      taxYen: quote.taxYen,
      forcedFeeYen: quote.forcedFeeYen,
      netProceedsYen: quote.netProceedsYen,
      realizedPnlYen,
      forced: Boolean(options.forced),
      viaService: options.viaService ?? null,
    },
  };
  return { quote, realizedPnlYen, event };
}

export function refreshLandMarketAtClose(state: MultiGameState, closingTurn: number): MultiEngineEvent[] {
  const events: MultiEngineEvent[] = [];
  for (const def of state.scenario.landParcels) {
    const parcel = state.land[def.id];
    if (!parcel) throw new InvariantError(`missing land state for ${def.id}`);
    const previousValueYen = parcel.marketValueYen;
    const nextValueYen = def.referenceValuesYen[closingTurn]!;
    parcel.marketValueYen = nextValueYen;
    events.push({
      type: 'LandRevalued',
      turnIndex: closingTurn,
      details: {
        parcelId: def.id,
        previousValueYen,
        marketValueYen: nextValueYen,
        owned: parcel.owned,
      },
    });
  }
  return events;
}

export function totalOwnedLandMarketValueYen(state: MultiGameState): number {
  let total = 0;
  for (const def of state.scenario.landParcels) {
    const parcel = state.land[def.id];
    if (parcel?.owned) {
      total = safeAdd(total, parcel.marketValueYen, 'owned land market value');
    }
  }
  return total;
}
