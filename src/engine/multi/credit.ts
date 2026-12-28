import { InvariantError, RuleError } from '../errors';
import {
  BP,
  clampInt,
  mulDivCeilUnsigned,
  mulDivFloorUnsigned,
  mulDivRoundUnsigned,
  requirePositiveSafeInteger,
  safeAdd,
  safeMul,
  safeSub,
} from '../math';
import { sellLandParcel, totalOwnedLandMarketValueYen, totalOwnedLandReportedValueYen } from './land';
import { executeAssetOrder } from './market';
import { drawBp } from './rng';
import type {
  MigrationMonthPolicy,
  MultiBankProductDefinition,
  MultiCollateralKind,
  MultiEngineEvent,
  MultiGameState,
  MultiLoanContract,
  MultiPoolId,
  MultiPoolSummaryView,
} from './types';

export const MULTI_POOL_IDS: readonly MultiPoolId[] = ['stock', 'land', 'unsecured'];

export function poolIdForCollateral(collateral: MultiCollateralKind): MultiPoolId {
  if (collateral === 'stock') return 'stock';
  if (collateral === 'land') return 'land';
  return 'unsecured';
}

export function productDefinition(state: MultiGameState, productId: string): MultiBankProductDefinition {
  const product = state.scenario.bankProducts.find((item) => item.id === productId);
  if (!product) throw new RuleError('UNKNOWN_PRODUCT', `Unknown bank product ${productId}`);
  return product;
}

export function policyForTurn(state: MultiGameState, turnIndex: number): MigrationMonthPolicy {
  const clamped = Math.min(Math.max(0, turnIndex), state.scenario.turns - 1);
  const policy = state.scenario.policyByTurn[clamped];
  if (!policy) throw new InvariantError(`missing policy for turn ${clamped}`);
  return policy;
}

export function totalStockMarketValueYen(state: MultiGameState): number {
  let total = 0;
  for (const asset of state.scenario.assets) {
    const qty = state.positions[asset.id]?.qty ?? 0;
    if (qty > 0) {
      total = safeAdd(
        total,
        safeMul(qty, state.markets[asset.id]!.priceYen, 'stock market value'),
        'total stock market value',
      );
    }
  }
  return total;
}

export function totalDebtYen(state: MultiGameState): number {
  let total = 0;
  for (const contract of state.contracts) {
    if (contract.balance.status !== 'closed') {
      total = safeAdd(total, contract.balance.principalYen, 'total debt');
    }
  }
  return total;
}

export function totalUnpaidInterestYen(state: MultiGameState): number {
  let total = 0;
  for (const contract of state.contracts) {
    if (contract.balance.status !== 'closed') {
      total = safeAdd(total, contract.balance.unpaidInterestYen, 'total unpaid interest');
    }
  }
  return total;
}

export function poolDebtYen(state: MultiGameState, poolId: MultiPoolId): number {
  let total = 0;
  for (const contract of state.contracts) {
    if (contract.terms.poolId === poolId && contract.balance.status !== 'closed') {
      total = safeAdd(total, contract.balance.principalYen, `${poolId} pool debt`);
    }
  }
  return total;
}

export function poolUnpaidInterestYen(state: MultiGameState, poolId: MultiPoolId): number {
  let total = 0;
  for (const contract of state.contracts) {
    if (contract.terms.poolId === poolId && contract.balance.status !== 'closed') {
      total = safeAdd(total, contract.balance.unpaidInterestYen, `${poolId} pool unpaid interest`);
    }
  }
  return total;
}

export function shortTermDebtYen(state: MultiGameState): number {
  let total = 0;
  for (const contract of state.contracts) {
    if (contract.balance.status !== 'closed' && contract.terms.isShortTerm) {
      total = safeAdd(total, contract.balance.principalYen, 'short-term debt');
    }
  }
  return total;
}

export function computeNetWorthYen(state: MultiGameState): number {
  const assets = safeAdd(
    safeAdd(state.cashYen, totalStockMarketValueYen(state), 'cash plus stocks'),
    totalOwnedLandMarketValueYen(state),
    'total gross assets',
  );
  const liabilities = safeAdd(totalDebtYen(state), totalUnpaidInterestYen(state), 'total liabilities');
  return safeSub(assets, liabilities, 'net worth');
}

/** Company-book net worth used only for the own-company share price. */
export function computeReportedNetWorthYen(state: MultiGameState): number {
  const assets = safeAdd(
    safeAdd(state.cashYen, totalStockMarketValueYen(state), 'cash plus listed stocks'),
    totalOwnedLandReportedValueYen(state),
    'cash plus listed stocks plus reported land',
  );
  const liabilities = safeAdd(totalDebtYen(state), totalUnpaidInterestYen(state), 'total liabilities');
  return safeSub(assets, liabilities, 'reported net worth');
}

export function ownSharePriceYen(state: MultiGameState): number {
  const equity = Math.max(0, computeReportedNetWorthYen(state));
  return mulDivFloorUnsigned(equity, 1, state.scenario.company.totalShares, 'own share price');
}

export function companyMarketCapYen(state: MultiGameState): number {
  return safeMul(ownSharePriceYen(state), state.scenario.company.totalShares, 'company market cap');
}

export function playerOwnShareValueYen(state: MultiGameState): number {
  return safeMul(ownSharePriceYen(state), state.company.playerShares, 'player own share value');
}

export function poolCollateralValueYen(state: MultiGameState, poolId: MultiPoolId): number {
  const policy = policyForTurn(state, state.turnIndex);
  if (poolId === 'stock') {
    const gross = safeAdd(
      totalStockMarketValueYen(state),
      playerOwnShareValueYen(state),
      'stock pool gross collateral',
    );
    return mulDivFloorUnsigned(gross, policy.stockDiscountBp, BP, 'stock collateral value');
  }
  if (poolId === 'land') {
    const gross = totalOwnedLandMarketValueYen(state);
    return mulDivFloorUnsigned(gross, policy.landApprFactorBp, BP, 'land collateral value');
  }
  return Math.max(0, computeNetWorthYen(state));
}

export function poolCapacityYen(state: MultiGameState, poolId: MultiPoolId): number {
  const policy = policyForTurn(state, state.turnIndex);
  if (poolId === 'stock') {
    return mulDivFloorUnsigned(
      poolCollateralValueYen(state, 'stock'),
      policy.stockPoolLtvBp,
      BP,
      'stock pool capacity',
    );
  }
  if (poolId === 'land') {
    return mulDivFloorUnsigned(
      poolCollateralValueYen(state, 'land'),
      policy.landPoolLtvBp,
      BP,
      'land pool capacity',
    );
  }
  const unsecuredProduct = state.scenario.bankProducts.find(
    (product) => product.type === 'loan' && product.collateral === 'none',
  );
  const limitBp = unsecuredProduct?.limitBp ?? 0;
  return mulDivFloorUnsigned(
    poolCollateralValueYen(state, 'unsecured'),
    limitBp,
    BP,
    'unsecured credit capacity',
  );
}

export function poolAvailableYen(state: MultiGameState, poolId: MultiPoolId): number {
  const capacity = poolCapacityYen(state, poolId);
  const debt = poolDebtYen(state, poolId);
  return Math.max(0, capacity - debt);
}

export function poolSummary(state: MultiGameState, poolId: MultiPoolId): MultiPoolSummaryView {
  const collateralValueYen = poolCollateralValueYen(state, poolId);
  const capacityYen = poolCapacityYen(state, poolId);
  const debtYen = poolDebtYen(state, poolId);
  return {
    poolId,
    collateralValueYen,
    capacityYen,
    debtYen,
    availableYen: Math.max(0, capacityYen - debtYen),
  };
}

export function productAnnualRateBp(
  state: MultiGameState,
  product: MultiBankProductDefinition,
  turnIndex = state.turnIndex,
): number {
  const policy = policyForTurn(state, turnIndex);
  return Math.max(0, safeAdd(policy.policyRateAnnualBp, product.rateSpreadBp ?? 0, 'product annual rate'));
}

export function productShortBp(
  state: MultiGameState,
  product: MultiBankProductDefinition,
  turnIndex = state.turnIndex,
): number {
  if (product.fixedShortBp !== null && product.fixedShortBp !== undefined) {
    return product.fixedShortBp;
  }
  return policyForTurn(state, turnIndex).newBorrowShortBp;
}

function nextContractId(state: MultiGameState): string {
  const id = `LN-${String(state.nextContractNumber).padStart(4, '0')}`;
  state.nextContractNumber += 1;
  return id;
}

function openContract(
  state: MultiGameState,
  product: MultiBankProductDefinition,
  poolId: MultiPoolId,
  principalYen: number,
  isShortTerm: boolean,
  annualRateBp: number,
  openedTurnIndex: number,
): MultiLoanContract {
  const termMonths = isShortTerm
    ? state.scenario.credit.shortTermMonths
    : state.scenario.credit.longTermMonths;
  const contract: MultiLoanContract = {
    terms: {
      contractId: nextContractId(state),
      productId: product.id,
      poolId,
      isShortTerm,
      originalPrincipalYen: principalYen,
      annualRateBp,
      termMonths,
      openedTurnIndex,
      maturityTurnIndex: openedTurnIndex + termMonths,
    },
    balance: {
      principalYen,
      unpaidInterestYen: 0,
      status: 'active',
    },
  };
  state.contracts.push(contract);
  return contract;
}

/**
 * Explicit borrowing command. Splits drawdown into real short-term and long-term
 * contracts with frozen terms; never borrows for service products (e.g. B-003).
 */
export function borrowFromProduct(
  state: MultiGameState,
  productId: string,
  amountYen: number,
): MultiEngineEvent[] {
  requirePositiveSafeInteger(amountYen, 'amountYen', 'INVALID_AMOUNT');
  const product = productDefinition(state, productId);
  if (product.type !== 'loan') {
    throw new RuleError('NOT_A_LOAN_PRODUCT', `${product.id} (${product.name}) is a service, not a loan`);
  }
  const poolId = poolIdForCollateral(product.collateral);
  const available = poolAvailableYen(state, poolId);
  if (amountYen > available) {
    throw new RuleError(
      'INSUFFICIENT_CREDIT',
      `Requested ${amountYen} exceeds available ${poolId} pool credit ${available}`,
    );
  }
  const cashAfter = safeAdd(state.cashYen, amountYen, 'cash after borrow');
  if (cashAfter > state.scenario.limits.maxMoneyYen) {
    throw new RuleError('MONEY_LIMIT', 'Cash exceeds technical money limit');
  }
  const annualRateBp = productAnnualRateBp(state, product);
  const shortBp = productShortBp(state, product);
  const shortPrincipal = mulDivRoundUnsigned(amountYen, shortBp, BP, 'short-term borrow slice');
  const longPrincipal = amountYen - shortPrincipal;
  const events: MultiEngineEvent[] = [];
  if (shortPrincipal > 0) {
    const shortContract = openContract(state, product, poolId, shortPrincipal, true, annualRateBp, state.turnIndex);
    events.push({
      type: 'LoanOpened',
      turnIndex: state.turnIndex,
      details: {
        contractId: shortContract.terms.contractId,
        productId: product.id,
        poolId,
        isShortTerm: true,
        principalYen: shortPrincipal,
        annualRateBp,
        termMonths: shortContract.terms.termMonths,
        maturityTurnIndex: shortContract.terms.maturityTurnIndex,
      },
    });
  }
  if (longPrincipal > 0) {
    const longContract = openContract(state, product, poolId, longPrincipal, false, annualRateBp, state.turnIndex);
    events.push({
      type: 'LoanOpened',
      turnIndex: state.turnIndex,
      details: {
        contractId: longContract.terms.contractId,
        productId: product.id,
        poolId,
        isShortTerm: false,
        principalYen: longPrincipal,
        annualRateBp,
        termMonths: longContract.terms.termMonths,
        maturityTurnIndex: longContract.terms.maturityTurnIndex,
      },
    });
  }
  state.cashYen = cashAfter;
  return events;
}

function payContractWithCash(
  state: MultiGameState,
  contract: MultiLoanContract,
  maxAmountYen: number,
): { interestPaidYen: number; principalPaidYen: number; closed: boolean } {
  const budget = Math.min(state.cashYen, maxAmountYen);
  if (budget <= 0 || contract.balance.status === 'closed') {
    return { interestPaidYen: 0, principalPaidYen: 0, closed: false };
  }
  const interestPaidYen = Math.min(budget, contract.balance.unpaidInterestYen);
  const remainingAfterInterest = budget - interestPaidYen;
  const principalPaidYen = Math.min(remainingAfterInterest, contract.balance.principalYen);
  const spent = interestPaidYen + principalPaidYen;
  if (spent === 0) return { interestPaidYen: 0, principalPaidYen: 0, closed: false };

  state.cashYen = safeSub(state.cashYen, spent, 'cash after contract payment');
  contract.balance.unpaidInterestYen = safeSub(
    contract.balance.unpaidInterestYen,
    interestPaidYen,
    'unpaid interest after payment',
  );
  contract.balance.principalYen = safeSub(
    contract.balance.principalYen,
    principalPaidYen,
    'principal after payment',
  );
  let closed = false;
  if (contract.balance.principalYen === 0 && contract.balance.unpaidInterestYen === 0) {
    contract.balance.status = 'closed';
    closed = true;
  } else if (contract.balance.unpaidInterestYen === 0 && contract.balance.status === 'delinquent') {
    contract.balance.status = 'active';
  }
  return { interestPaidYen, principalPaidYen, closed };
}

/** Single-contract repayment; never mutates other contracts. */
export function repayContract(
  state: MultiGameState,
  contractId: string,
  amountYen: number,
): MultiEngineEvent {
  requirePositiveSafeInteger(amountYen, 'amountYen', 'INVALID_AMOUNT');
  const contract = state.contracts.find((item) => item.terms.contractId === contractId);
  if (!contract) throw new RuleError('UNKNOWN_CONTRACT', `Unknown contract ${contractId}`);
  if (contract.balance.status === 'closed') {
    throw new RuleError('CONTRACT_CLOSED', `Contract ${contractId} is already closed`);
  }
  const totalOwed = safeAdd(contract.balance.principalYen, contract.balance.unpaidInterestYen, 'contract total owed');
  if (amountYen > totalOwed) {
    throw new RuleError('OVERPAYMENT', `Repay amount ${amountYen} exceeds contract balance ${totalOwed}`);
  }
  if (state.cashYen < amountYen) {
    throw new RuleError('INSUFFICIENT_CASH', 'Not enough cash to repay this contract');
  }
  const paid = payContractWithCash(state, contract, amountYen);
  return {
    type: 'LoanRepaid',
    turnIndex: state.turnIndex,
    details: {
      contractId,
      productId: contract.terms.productId,
      poolId: contract.terms.poolId,
      interestPaidYen: paid.interestPaidYen,
      principalPaidYen: paid.principalPaidYen,
      remainingPrincipalYen: contract.balance.principalYen,
      remainingInterestYen: contract.balance.unpaidInterestYen,
      closed: paid.closed,
    },
  };
}

function liquidateCashAcrossPool(
  state: MultiGameState,
  poolId: MultiPoolId,
  targetAmountYen: number,
  closingTurn: number,
  events: MultiEngineEvent[],
): number {
  let remaining = Math.min(state.cashYen, Math.max(0, targetAmountYen));
  let paidTotal = 0;
  for (const contract of state.contracts) {
    if (remaining <= 0) break;
    if (contract.terms.poolId !== poolId || contract.balance.status === 'closed') continue;
    const paid = payContractWithCash(state, contract, remaining);
    const spent = paid.interestPaidYen + paid.principalPaidYen;
    if (spent > 0) {
      remaining -= spent;
      paidTotal += spent;
      events.push({
        type: 'PoolCashCure',
        turnIndex: closingTurn,
        details: {
          poolId,
          contractId: contract.terms.contractId,
          interestPaidYen: paid.interestPaidYen,
          principalPaidYen: paid.principalPaidYen,
          closed: paid.closed,
        },
      });
    }
  }
  return paidTotal;
}

function highestPriceOwnedStock(state: MultiGameState): string | null {
  let bestId: string | null = null;
  let bestValue = 0;
  for (const asset of state.scenario.assets) {
    const qty = state.positions[asset.id]?.qty ?? 0;
    if (qty <= 0) continue;
    const hasBid = state.markets[asset.id]!.ladder.some((order) => order.side === 'buy' && order.remainingQty > 0);
    if (!hasBid) continue;
    const value = safeMul(qty, state.markets[asset.id]!.priceYen, 'candidate forced sale value');
    if (value > bestValue) {
      bestValue = value;
      bestId = asset.id;
    }
  }
  return bestId;
}

function sellOwnSharesForced(
  state: MultiGameState,
  closingTurn: number,
): { qty: number; netCashYen: number; event: MultiEngineEvent } | null {
  const ownedQty = state.company.playerShares;
  if (ownedQty <= 0) return null;
  const priceYen = ownSharePriceYen(state);
  if (priceYen <= 0) return null;
  const neededYen = poolNeededCashCureYen(state, 'stock', closingTurn);
  if (neededYen <= 0) return null;
  const fees = state.scenario.fees;
  const extraFeeBp = state.scenario.credit.forcedSaleFeeBp;
  const totalFeeBp = safeAdd(
    safeAdd(fees.sellCommissionBp, fees.sellTaxBp, 'own share forced sale fees'),
    extraFeeBp,
    'own share forced sale fees',
  );
  const feePerShareApprox = mulDivCeilUnsigned(priceYen, totalFeeBp, BP, 'own share forced fee per share');
  const netPerShareApprox = Math.max(1, priceYen - feePerShareApprox);
  const qty = Math.min(ownedQty, Math.max(1, Math.ceil(neededYen / netPerShareApprox)));
  const grossYen = safeMul(qty, priceYen, 'forced own share gross');
  const commissionYen = mulDivCeilUnsigned(grossYen, fees.sellCommissionBp, BP, 'own share forced commission');
  const taxYen = mulDivCeilUnsigned(grossYen, fees.sellTaxBp, BP, 'own share forced tax');
  const forcedFeeYen = mulDivCeilUnsigned(grossYen, extraFeeBp, BP, 'own share forced fee');
  const charges = safeAdd(safeAdd(commissionYen, taxYen, 'own share forced charges'), forcedFeeYen, 'own share forced charges');
  const netCashYen = Math.max(0, grossYen - charges);
  if (netCashYen <= 0) return null;
  const cashAfter = safeAdd(state.cashYen, netCashYen, 'cash after forced own share sale');
  if (cashAfter > state.scenario.limits.maxMoneyYen) throw new RuleError('MONEY_LIMIT', 'Cash exceeds technical money limit');
  const playerBefore = ownedQty;
  state.cashYen = cashAfter;
  state.company.playerShares = safeSub(ownedQty, qty, 'player shares after forced sale');
  const totalShares = state.scenario.company.totalShares;
  return {
    qty,
    netCashYen,
    event: {
      type: 'OwnSharesForcedSold',
      turnIndex: closingTurn,
      details: {
        poolId: 'stock',
        qty,
        priceYen,
        grossYen,
        commissionYen,
        taxYen,
        forcedFeeYen,
        netCashYen,
        playerSharesBefore: playerBefore,
        playerSharesAfter: state.company.playerShares,
        externalSharesAfter: totalShares - state.company.playerShares,
        playerStakeBp: mulDivFloorUnsigned(state.company.playerShares, BP, totalShares, 'forced player stake'),
        sharePriceAfterYen: ownSharePriceYen(state),
        marketCapAfterYen: companyMarketCapYen(state),
      },
    },
  };
}

function highestValueOwnedLand(state: MultiGameState): string | null {
  let bestId: string | null = null;
  let bestValue = 0;
  for (const def of state.scenario.landParcels) {
    const parcel = state.land[def.id];
    if (!parcel?.owned) continue;
    if (parcel.marketValueYen > bestValue) {
      bestValue = parcel.marketValueYen;
      bestId = def.id;
    }
  }
  return bestId;
}

function poolHasBreachOrDelinquency(state: MultiGameState, poolId: MultiPoolId, closingTurn: number): boolean {
  if (poolId !== 'unsecured' && poolDebtYen(state, poolId) > poolCapacityYen(state, poolId)) {
    return true;
  }
  return state.contracts.some(
    (contract) =>
      contract.terms.poolId === poolId &&
      contract.balance.status !== 'closed' &&
      (contract.balance.unpaidInterestYen > 0 || closingTurn >= contract.terms.maturityTurnIndex),
  );
}

function poolNeededCashCureYen(state: MultiGameState, poolId: MultiPoolId, closingTurn: number): number {
  let dueInterest = 0;
  let dueMaturedPrincipal = 0;
  for (const contract of state.contracts) {
    if (contract.terms.poolId !== poolId || contract.balance.status === 'closed') continue;
    dueInterest = safeAdd(dueInterest, contract.balance.unpaidInterestYen, 'due interest');
    if (closingTurn >= contract.terms.maturityTurnIndex) {
      dueMaturedPrincipal = safeAdd(dueMaturedPrincipal, contract.balance.principalYen, 'matured principal');
    }
  }
  const excess = poolId === 'unsecured' ? 0 : Math.max(0, poolDebtYen(state, poolId) - poolCapacityYen(state, poolId));
  return Math.max(safeAdd(dueInterest, dueMaturedPrincipal, 'due matured balance'), safeAdd(dueInterest, excess, 'margin deficit'));
}

export interface MonthCreditSettlementResult {
  dividendIncomeYen: number;
  rentIncomeYen: number;
  forcedSalesThisMonth: number;
  events: MultiEngineEvent[];
}

/**
 * Settle one month close AFTER market reference paths have refreshed:
 *  1. Dividends and rent (from current game prices)
 *  2. Per-contract monthly interest (annualRateBp / 12, cash-first, no negative cash)
 *  3. Maturing contract rollover (deterministic RNG approval; old closed + new opened)
 *  4. Cash-first margin call & pool-isolated forced sales (stock/land)
 *  5. Default / bankruptcy check
 */
export function settleMonthCloseCredit(
  state: MultiGameState,
  closingTurn: number,
): MonthCreditSettlementResult {
  const policy = policyForTurn(state, closingTurn);
  const events: MultiEngineEvent[] = [];
  let forcedSalesThisMonth = 0;

  // 1. Income: dividends & rent derived from current game prices.
  const stockValue = totalStockMarketValueYen(state);
  const landValue = totalOwnedLandMarketValueYen(state);
  const dividendIncomeYen = mulDivFloorUnsigned(stockValue, policy.dividendYieldAnnualBp, BP * 12, 'dividend income');
  const rentIncomeYen = mulDivFloorUnsigned(landValue, policy.rentYieldAnnualBp, BP * 12, 'rent income');
  const totalIncome = safeAdd(dividendIncomeYen, rentIncomeYen, 'total monthly income');
  if (totalIncome > 0) {
    state.cashYen = Math.min(state.scenario.limits.maxMoneyYen, safeAdd(state.cashYen, totalIncome, 'cash after income'));
    events.push({
      type: 'IncomePaid',
      turnIndex: closingTurn,
      details: {
        dividendIncomeYen,
        rentIncomeYen,
        totalIncomeYen: totalIncome,
        cashAfterYen: state.cashYen,
      },
    });
  }

  // 2. Per-contract monthly interest accrual & cash-first payment.
  for (const contract of state.contracts) {
    if (contract.balance.status === 'closed' || contract.balance.principalYen <= 0) continue;
    const due = mulDivCeilUnsigned(contract.balance.principalYen, contract.terms.annualRateBp, BP * 12, 'monthly interest');
    contract.balance.unpaidInterestYen = safeAdd(
      contract.balance.unpaidInterestYen,
      due,
      'accrued unpaid interest',
    );
    const paid = payContractWithCash(state, contract, contract.balance.unpaidInterestYen);
    if (contract.balance.unpaidInterestYen > 0) {
      contract.balance.status = 'delinquent';
    }
    events.push({
      type: 'InterestAssessed',
      turnIndex: closingTurn,
      details: {
        contractId: contract.terms.contractId,
        poolId: contract.terms.poolId,
        dueYen: due,
        paidYen: paid.interestPaidYen,
        unpaidAfterYen: contract.balance.unpaidInterestYen,
      },
    });
  }

  // 3. Maturing contract rollover (Stage C): snapshot IDs so newly opened contracts aren't reprocessed.
  const maturingContracts = state.contracts.filter(
    (contract) => contract.balance.status !== 'closed' && closingTurn >= contract.terms.maturityTurnIndex,
  );
  for (const contract of maturingContracts) {
    // If cash fully pays off the maturing contract (interest + principal), close it cleanly without rolling over.
    const totalOwed = safeAdd(contract.balance.principalYen, contract.balance.unpaidInterestYen, 'maturing total owed');
    if (state.cashYen >= totalOwed) {
      const paid = payContractWithCash(state, contract, totalOwed);
      events.push({
        type: 'LoanMaturedPaid',
        turnIndex: closingTurn,
        details: {
          contractId: contract.terms.contractId,
          poolId: contract.terms.poolId,
          interestPaidYen: paid.interestPaidYen,
          principalPaidYen: paid.principalPaidYen,
        },
      });
      continue;
    }

    // Pay any unpaid interest first from cash before evaluating rollover.
    if (contract.balance.unpaidInterestYen > 0 && state.cashYen > 0) {
      payContractWithCash(state, contract, contract.balance.unpaidInterestYen);
    }

    const debtTotal = totalDebtYen(state);
    const shortRatioBp = debtTotal > 0 ? mulDivRoundUnsigned(shortTermDebtYen(state), BP, debtTotal, 'short ratio') : 0;
    const penaltyBp = mulDivRoundUnsigned(
      shortRatioBp,
      state.scenario.credit.rolloverShortPenaltyBp,
      BP,
      'rollover penalty',
    );
    const approvalChanceBp = clampInt(policy.rolloverBaseBp - penaltyBp, 500, 9950);
    const roll = drawBp(state);

    if (roll < approvalChanceBp) {
      const product = productDefinition(state, contract.terms.productId);
      const oldPrincipal = contract.balance.principalYen;
      const carryInterest = contract.balance.unpaidInterestYen;
      const newRateBp = productAnnualRateBp(state, product, closingTurn);
      contract.balance.principalYen = 0;
      contract.balance.unpaidInterestYen = 0;
      contract.balance.status = 'closed';

      const replacement = openContract(
        state,
        product,
        contract.terms.poolId,
        oldPrincipal,
        true,
        newRateBp,
        closingTurn,
      );
      if (carryInterest > 0) {
        replacement.balance.unpaidInterestYen = carryInterest;
        replacement.balance.status = 'delinquent';
      }
      events.push({
        type: 'RolloverApproved',
        turnIndex: closingTurn,
        details: {
          oldContractId: contract.terms.contractId,
          newContractId: replacement.terms.contractId,
          productId: product.id,
          poolId: contract.terms.poolId,
          principalYen: oldPrincipal,
          newAnnualRateBp: newRateBp,
          approvalChanceBp,
          rngDrawBp: roll,
        },
      });
    } else {
      contract.balance.status = 'delinquent';
      events.push({
        type: 'RolloverDenied',
        turnIndex: closingTurn,
        details: {
          contractId: contract.terms.contractId,
          productId: contract.terms.productId,
          poolId: contract.terms.poolId,
          principalYen: contract.balance.principalYen,
          unpaidInterestYen: contract.balance.unpaidInterestYen,
          approvalChanceBp,
          rngDrawBp: roll,
        },
      });
    }
  }

  // 4. Cash-first margin call & pool-isolated forced sales.
  for (const poolId of MULTI_POOL_IDS) {
    if (!poolHasBreachOrDelinquency(state, poolId, closingTurn)) continue;

    // Step A: Cash first.
    const neededInitial = poolNeededCashCureYen(state, poolId, closingTurn);
    if (neededInitial > 0 && state.cashYen > 0) {
      liquidateCashAcrossPool(state, poolId, neededInitial, closingTurn, events);
    }

    // Step B: Pool-isolated forced sales if still breached or delinquent.
    if (poolId === 'stock') {
      let guard = 0;
      while (poolHasBreachOrDelinquency(state, 'stock', closingTurn) && guard < 100) {
        guard += 1;
        let sold = false;
        const assetId = highestPriceOwnedStock(state);
        if (assetId) {
          const ownedQty = state.positions[assetId]!.qty;
          const bidQty = state.markets[assetId]!.ladder
            .filter((order) => order.side === 'buy' && order.remainingQty > 0)
            .reduce((sum, order) => safeAdd(sum, order.remainingQty, 'forced sale bid depth'), 0);
          const sellQty = Math.min(ownedQty, bidQty);
          if (sellQty > 0) {
            const trade = executeAssetOrder(state, assetId, 'sell', sellQty, {
              extraFeeBp: state.scenario.credit.forcedSaleFeeBp,
              forced: true,
            });
            if (trade.filledQty > 0) {
              sold = true;
              forcedSalesThisMonth += 1;
              state.forcedSaleCount += 1;
              if (trade.event) events.push(trade.event);
              events.push({
                type: 'ForcedSaleExecuted',
                turnIndex: closingTurn,
                details: {
                  poolId: 'stock',
                  assetId,
                  qty: trade.filledQty,
                  netCashYen: trade.netCashYen,
                },
              });
            }
          }
        }
        if (!sold) {
          const ownSale = sellOwnSharesForced(state, closingTurn);
          if (!ownSale) break;
          forcedSalesThisMonth += 1;
          state.forcedSaleCount += 1;
          events.push(ownSale.event);
          events.push({
            type: 'ForcedSaleExecuted',
            turnIndex: closingTurn,
            details: {
              poolId: 'stock',
              assetId: 'OWN',
              qty: ownSale.qty,
              netCashYen: ownSale.netCashYen,
            },
          });
        }
        const needed = poolNeededCashCureYen(state, 'stock', closingTurn);
        liquidateCashAcrossPool(state, 'stock', needed, closingTurn, events);
      }
    } else if (poolId === 'land') {
      let guard = 0;
      while (poolHasBreachOrDelinquency(state, 'land', closingTurn) && guard < 32) {
        guard += 1;
        const parcelId = highestValueOwnedLand(state);
        if (!parcelId) break;
        const sale = sellLandParcel(state, parcelId, { forced: true });
        forcedSalesThisMonth += 1;
        state.forcedSaleCount += 1;
        events.push(sale.event);
        events.push({
          type: 'ForcedSaleExecuted',
          turnIndex: closingTurn,
          details: {
            poolId: 'land',
            parcelId,
            netCashYen: sale.quote.netProceedsYen,
          },
        });
        const needed = poolNeededCashCureYen(state, 'land', closingTurn);
        liquidateCashAcrossPool(state, 'land', needed, closingTurn, events);
      }
    }

    // Step C: Default check for this pool.
    if (poolHasBreachOrDelinquency(state, poolId, closingTurn)) {
      for (const contract of state.contracts) {
        if (contract.terms.poolId === poolId && contract.balance.status !== 'closed') {
          contract.balance.status = 'defaulted';
        }
      }
      state.ended = true;
      state.endReason = 'DEFAULT';
      events.push({
        type: 'PoolDefaulted',
        turnIndex: closingTurn,
        details: {
          poolId,
          debtYen: poolDebtYen(state, poolId),
          capacityYen: poolCapacityYen(state, poolId),
          unpaidInterestYen: poolUnpaidInterestYen(state, poolId),
        },
      });
      break;
    }
  }

  // 5. Bankruptcy check.
  if (!state.ended && computeNetWorthYen(state) < 0) {
    state.ended = true;
    state.endReason = 'BANKRUPTCY';
    events.push({
      type: 'Bankruptcy',
      turnIndex: closingTurn,
      details: {
        netWorthYen: computeNetWorthYen(state),
      },
    });
  }

  return { dividendIncomeYen, rentIncomeYen, forcedSalesThisMonth, events };
}
