import { InvariantError, RuleError } from '../errors';
import {
  BP,
  mulDivCeilUnsigned,
  mulDivFloorUnsigned,
  requirePositiveSafeInteger,
  safeAdd,
  safeMul,
  safeSub,
} from '../math';
import { companyMarketCapYen, ownSharePriceYen } from './credit';
import type { MultiEngineEvent, MultiGameState } from './types';

export function totalOwnCompanyShares(state: MultiGameState): number {
  const total = state.scenario.company.totalShares;
  if (!Number.isSafeInteger(total) || total <= 0) throw new InvariantError('scenario company totalShares is invalid');
  return total;
}

export function externalOwnShares(state: MultiGameState): number {
  return safeSub(totalOwnCompanyShares(state), state.company.playerShares, 'external own shares');
}

export function playerStakeBp(state: MultiGameState): number {
  return mulDivFloorUnsigned(state.company.playerShares, BP, totalOwnCompanyShares(state), 'player stake');
}

export function ownShareTradedThisTurn(state: MultiGameState): boolean {
  return state.company.lastOwnShareTradeTurnIndex === state.turnIndex;
}

/** Buy/sell existing own-company shares against the external market. */
export function tradeOwnShares(state: MultiGameState, side: 'buy' | 'sell', qty: number): MultiEngineEvent {
  requirePositiveSafeInteger(qty, 'qty', 'INVALID_QUANTITY');
  if (ownShareTradedThisTurn(state)) {
    throw new RuleError('OWN_SHARE_TRADE_USED', 'Own shares can only be traded once per turn');
  }
  const total = totalOwnCompanyShares(state);
  const playerBefore = state.company.playerShares;
  const externalBefore = total - playerBefore;
  if (side === 'sell' && qty > playerBefore) {
    throw new RuleError('INSUFFICIENT_OWN_SHARES', `Cannot sell ${qty} own shares with only ${playerBefore} owned`);
  }
  if (side === 'buy' && qty > externalBefore) {
    throw new RuleError('INSUFFICIENT_EXTERNAL_SHARES', `Cannot buy ${qty} own shares with only ${externalBefore} external`);
  }
  const priceYen = ownSharePriceYen(state);
  if (priceYen <= 0) throw new RuleError('NO_EQUITY_VALUE', 'Own-company shares have no positive value');
  const grossYen = safeMul(qty, priceYen, 'own share gross');
  const fees = state.scenario.fees;
  let commissionYen = 0;
  let taxYen = 0;
  let netCashYen = 0;
  if (side === 'buy') {
    commissionYen = mulDivCeilUnsigned(grossYen, fees.buyCommissionBp, BP, 'own share buy commission');
    const totalCost = safeAdd(grossYen, commissionYen, 'own share buy cost');
    if (state.cashYen < totalCost) throw new RuleError('INSUFFICIENT_CASH', 'Not enough cash to buy own shares');
    state.cashYen = safeSub(state.cashYen, totalCost, 'cash after own share buy');
    state.company.playerShares = safeAdd(playerBefore, qty, 'player shares after buy');
    netCashYen = -totalCost;
  } else {
    commissionYen = mulDivCeilUnsigned(grossYen, fees.sellCommissionBp, BP, 'own share sell commission');
    taxYen = mulDivCeilUnsigned(grossYen, fees.sellTaxBp, BP, 'own share sell tax');
    netCashYen = Math.max(0, safeSub(grossYen, safeAdd(commissionYen, taxYen, 'own share sale charges'), 'own share sale net'));
    const cashAfter = safeAdd(state.cashYen, netCashYen, 'cash after own share sale');
    if (cashAfter > state.scenario.limits.maxMoneyYen) {
      throw new RuleError('MONEY_LIMIT', 'Cash exceeds technical money limit');
    }
    state.cashYen = cashAfter;
    state.company.playerShares = safeSub(playerBefore, qty, 'player shares after sale');
  }
  state.company.lastOwnShareTradeTurnIndex = state.turnIndex;
  return {
    type: 'OwnSharesTraded',
    turnIndex: state.turnIndex,
    details: {
      side,
      qty,
      priceYen,
      grossYen,
      commissionYen,
      taxYen,
      netCashYen,
      playerSharesBefore: playerBefore,
      playerSharesAfter: state.company.playerShares,
      externalSharesAfter: total - state.company.playerShares,
      playerStakeBp: playerStakeBp(state),
      sharePriceAfterYen: ownSharePriceYen(state),
      marketCapAfterYen: companyMarketCapYen(state),
    },
  };
}
