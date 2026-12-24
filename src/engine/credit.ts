import { InvariantError, RuleError } from './errors';
import { executeLadderTrade } from './market';
import {
  BP,
  mulDivCeilUnsigned,
  mulDivFloorUnsigned,
  mulDivRoundUnsigned,
  requirePositiveSafeInteger,
  safeAdd,
  safeMul,
  safeSub,
} from './math';
import type { EngineEvent, GameState, LoanContract } from './types';

export interface MonthCreditResult {
  forcedSalesThisMonth: number;
  defaulted: boolean;
}

export interface PaymentSplit {
  interestPaidYen: number;
  principalPaidYen: number;
  amountPaidYen: number;
}

function event(type: string, monthIndex: number, details: EngineEvent['details']): EngineEvent {
  return { type, monthIndex, details };
}

function sortedContracts(state: GameState): LoanContract[] {
  return state.contracts
    .slice()
    .sort((a, b) => (a.terms.contractId < b.terms.contractId ? -1 : a.terms.contractId > b.terms.contractId ? 1 : 0));
}

export function totalPoolDebt(state: GameState): number {
  let debt = 0;
  for (const contract of state.contracts) {
    if (contract.balance.status === 'closed') continue;
    debt = safeAdd(debt, contract.balance.principalYen, 'pool principal');
    debt = safeAdd(debt, contract.balance.unpaidInterestYen, 'pool unpaid interest');
  }
  return debt;
}

export function totalUnpaidInterest(state: GameState): number {
  let total = 0;
  for (const contract of state.contracts) {
    if (contract.balance.status === 'closed') continue;
    total = safeAdd(total, contract.balance.unpaidInterestYen, 'unpaid interest');
  }
  return total;
}

export function stockMarketValueYen(state: GameState): number {
  return safeMul(state.position.qty, state.market.priceYen, 'stock market value');
}

function capacityForQtyAtPrice(state: GameState, qty: number, priceYen: number): number {
  const config = state.config;
  const marketValue = safeMul(qty, priceYen, 'hypothetical stock market value');
  const discounted = mulDivFloorUnsigned(marketValue, config.loan.discountBp, BP, 'collateral discount');
  return mulDivFloorUnsigned(discounted, config.loan.ltvBp, BP, 'collateral LTV');
}

/** capacity = market value * collateral discount * LTV, using the current game mark. */
export function poolCapacityYen(state: GameState): number {
  return capacityForQtyAtPrice(state, state.position.qty, state.market.priceYen);
}

export function availableBorrowingYen(state: GameState): number {
  return Math.max(0, poolCapacityYen(state) - totalPoolDebt(state));
}

export function netWorthYen(state: GameState): number {
  return safeSub(safeAdd(state.cashYen, stockMarketValueYen(state), 'assets'), totalPoolDebt(state), 'net worth');
}

export function monthlyInterestYen(principalYen: number, annualRateBp: number): number {
  // Phase 1 is a monthly clock: one twelfth of the annual simple rate, rounded
  // half-up to the yen once per contract per close. No intra-month day-count.
  return mulDivRoundUnsigned(principalYen, annualRateBp, BP * 12, 'monthly interest');
}

export function contractOutstandingYen(contract: LoanContract): number {
  return safeAdd(contract.balance.principalYen, contract.balance.unpaidInterestYen, 'contract outstanding');
}

function checkMoneyLimit(state: GameState, amount: number): void {
  if (amount < 0 || amount > state.config.limits.maxMoneyYen) {
    throw new RuleError('MONEY_LIMIT', `Amount exceeds the technical limit ${state.config.limits.maxMoneyYen}`);
  }
}

/** A new contract freezes every term at origination. Only its own balance may later change. */
export function originateLoan(state: GameState, amountYen: number): { contract: LoanContract; event: EngineEvent } {
  requirePositiveSafeInteger(amountYen, 'amountYen', 'INVALID_AMOUNT');
  if (amountYen > state.config.limits.maxMoneyYen) {
    throw new RuleError('MONEY_LIMIT', 'Loan amount exceeds the technical money limit');
  }
  const debtAfter = safeAdd(totalPoolDebt(state), amountYen, 'pool debt after borrowing');
  const capacity = poolCapacityYen(state);
  if (debtAfter > capacity) {
    throw new RuleError(
      'INSUFFICIENT_COLLATERAL',
      `Pool debt ${debtAfter} would exceed current capacity ${capacity}`,
    );
  }
  const cashAfter = safeAdd(state.cashYen, amountYen, 'cash after borrowing');
  checkMoneyLimit(state, cashAfter);

  const number = state.nextContractNumber;
  if (!Number.isSafeInteger(number) || number < 1) throw new InvariantError('invalid contract sequence');
  const contractId = `L-${String(number).padStart(6, '0')}`;
  const config = state.config.loan;
  const openedMonthIndex = state.monthIndex;
  const maturityMonthIndex = safeAdd(openedMonthIndex, config.termMonths, 'maturity month');
  const contract: LoanContract = {
    terms: {
      contractId,
      productId: config.productId,
      poolId: config.poolId,
      originalPrincipalYen: amountYen,
      annualRateBp: config.annualRateBp,
      termMonths: config.termMonths,
      openedMonthIndex,
      maturityMonthIndex,
    },
    balance: {
      principalYen: amountYen,
      unpaidInterestYen: 0,
      status: 'active',
    },
  };
  state.cashYen = cashAfter;
  state.contracts.push(contract);
  state.nextContractNumber = number + 1;
  return {
    contract,
    event: event('LoanOriginated', state.monthIndex, {
      contractId,
      productId: config.productId,
      poolId: config.poolId,
      amountYen,
      annualRateBp: config.annualRateBp,
      termMonths: config.termMonths,
      maturityMonthIndex,
    }),
  };
}

/** Pay only this contract: unpaid interest first, then principal. Never touches other contracts. */
export function repayContract(state: GameState, contractId: string, amountYen: number): {
  event: EngineEvent;
  interestPaidYen: number;
  principalPaidYen: number;
} {
  requirePositiveSafeInteger(amountYen, 'amountYen', 'INVALID_AMOUNT');
  const contract = state.contracts.find((c) => c.terms.contractId === contractId);
  if (!contract) throw new RuleError('UNKNOWN_CONTRACT', `Unknown contract ${contractId}`);
  if (contract.balance.status === 'closed') throw new RuleError('CONTRACT_CLOSED', `Contract ${contractId} is already closed`);
  const outstanding = contractOutstandingYen(contract);
  if (amountYen > outstanding) {
    throw new RuleError('EXCEEDS_DEBT', `Repayment ${amountYen} exceeds contract outstanding ${outstanding}`);
  }
  if (amountYen > state.cashYen) {
    throw new RuleError('INSUFFICIENT_CASH', `Repayment ${amountYen} exceeds available cash ${state.cashYen}`);
  }
  state.cashYen -= amountYen;
  let remaining = amountYen;
  const interestPaidYen = Math.min(contract.balance.unpaidInterestYen, remaining);
  contract.balance.unpaidInterestYen -= interestPaidYen;
  remaining -= interestPaidYen;
  const principalPaidYen = Math.min(contract.balance.principalYen, remaining);
  contract.balance.principalYen -= principalPaidYen;
  remaining -= principalPaidYen;
  if (remaining !== 0) throw new InvariantError('repayment allocation did not consume the amount');
  if (contract.balance.principalYen === 0 && contract.balance.unpaidInterestYen === 0) {
    contract.balance.status = 'closed';
  }
  return {
    interestPaidYen,
    principalPaidYen,
    event: event('LoanRepaid', state.monthIndex, {
      contractId,
      amountYen,
      interestPaidYen,
      principalPaidYen,
      remainingPrincipalYen: contract.balance.principalYen,
      remainingUnpaidInterestYen: contract.balance.unpaidInterestYen,
    }),
  };
}

function accrueMonthlyInterest(state: GameState, closingMonthIndex: number, events: EngineEvent[]): void {
  for (const contract of sortedContracts(state)) {
    if (contract.balance.status === 'closed' || contract.balance.status === 'defaulted') continue;
    const interest = monthlyInterestYen(contract.balance.principalYen, contract.terms.annualRateBp);
    contract.balance.unpaidInterestYen = safeAdd(
      contract.balance.unpaidInterestYen,
      interest,
      'unpaid interest after accrual',
    );
    events.push(event('InterestAccrued', closingMonthIndex, {
      contractId: contract.terms.contractId,
      principalYen: contract.balance.principalYen,
      annualRateBp: contract.terms.annualRateBp,
      amountYen: interest,
      unpaidInterestYen: contract.balance.unpaidInterestYen,
    }));
  }
}

/**
 * Pay contractual amounts from free cash, oldest contract first, interest before
 * principal within each contract. Cash can reach zero here; it is never allowed
 * to go negative.
 */
function payScheduledFromCash(
  state: GameState,
  closingMonthIndex: number,
  events: EngineEvent[],
): void {
  // Interest is due on every live contract before any matured principal is
  // prepaid. This prevents cash from closing an old loan's principal while a
  // different contract's interest goes delinquent.
  for (const contract of sortedContracts(state)) {
    if (contract.balance.status === 'closed' || contract.balance.status === 'defaulted') continue;
    const contractId = contract.terms.contractId;
    if (contract.balance.unpaidInterestYen > 0 && state.cashYen > 0) {
      const pay = Math.min(state.cashYen, contract.balance.unpaidInterestYen);
      state.cashYen -= pay;
      contract.balance.unpaidInterestYen -= pay;
      events.push(event('InterestPaid', closingMonthIndex, { contractId, amountYen: pay }));
    }
    if (contract.balance.unpaidInterestYen > 0) {
      events.push(event('InterestUnpaid', closingMonthIndex, {
        contractId,
        unpaidInterestYen: contract.balance.unpaidInterestYen,
      }));
    }
  }
  for (const contract of sortedContracts(state)) {
    if (contract.balance.status === 'closed' || contract.balance.status === 'defaulted') continue;
    const contractId = contract.terms.contractId;
    const matured = closingMonthIndex >= contract.terms.maturityMonthIndex;
    if (matured && contract.balance.principalYen > 0 && state.cashYen > 0) {
      const pay = Math.min(state.cashYen, contract.balance.principalYen);
      state.cashYen -= pay;
      contract.balance.principalYen -= pay;
      events.push(event('PrincipalPaid', closingMonthIndex, {
        contractId,
        amountYen: pay,
        reason: 'scheduled maturity',
      }));
    }
  }
}

/**
 * Margin cash cure: only if the pool would otherwise be undercollateralized,
 * spend free cash to prepay principal of that pool. This is the "cash first"
 * leg; it never sells collateral while cash can close the gap.
 */
function applyMarginCashCure(state: GameState, closingMonthIndex: number, events: EngineEvent[]): number {
  let totalPaid = 0;
  for (;;) {
    const gap = totalPoolDebt(state) - poolCapacityYen(state);
    if (gap <= 0 || state.cashYen <= 0) break;
    let remaining = Math.min(state.cashYen, gap);
    const cashBefore = state.cashYen;
    for (const contract of sortedContracts(state)) {
      if (remaining <= 0) break;
      if (contract.balance.status === 'closed' || contract.balance.status === 'defaulted') continue;
      if (contract.balance.principalYen <= 0) continue;
      const pay = Math.min(remaining, contract.balance.principalYen);
      state.cashYen -= pay;
      contract.balance.principalYen -= pay;
      remaining -= pay;
      totalPaid = safeAdd(totalPaid, pay, 'margin cash cure');
      events.push(event('PrincipalPaid', closingMonthIndex, {
        contractId: contract.terms.contractId,
        amountYen: pay,
        reason: 'margin cash cure',
      }));
    }
    if (state.cashYen === cashBefore) break;
  }
  if (totalPaid > 0) {
    events.push(event('CashCureApplied', closingMonthIndex, { amountYen: totalPaid }));
  }
  return totalPaid;
}

/** Apply bank-held forced-sale proceeds to this pool, oldest contract first. */
function payPoolFromCash(state: GameState, amountYen: number, closingMonthIndex: number, events: EngineEvent[]): number {
  let remaining = Math.min(amountYen, state.cashYen, totalPoolDebt(state));
  if (remaining <= 0) return 0;
  let paidTotal = 0;

  // 1. Overdue interest on every contract first.
  for (const contract of sortedContracts(state)) {
    if (remaining <= 0) break;
    if (contract.balance.status === 'closed' || contract.balance.status === 'defaulted') continue;
    const contractId = contract.terms.contractId;
    if (contract.balance.unpaidInterestYen > 0) {
      const payInterest = Math.min(remaining, contract.balance.unpaidInterestYen);
      contract.balance.unpaidInterestYen -= payInterest;
      remaining -= payInterest;
      state.cashYen -= payInterest;
      paidTotal += payInterest;
      events.push(event('InterestPaid', closingMonthIndex, {
        contractId,
        amountYen: payInterest,
        source: 'forced sale proceeds',
      }));
    }
  }
  // 2. Matured principal next.
  for (const contract of sortedContracts(state)) {
    if (remaining <= 0) break;
    if (contract.balance.status === 'closed' || contract.balance.status === 'defaulted') continue;
    if (closingMonthIndex < contract.terms.maturityMonthIndex) continue;
    const contractId = contract.terms.contractId;
    if (remaining > 0 && contract.balance.principalYen > 0) {
      const payPrincipal = Math.min(remaining, contract.balance.principalYen);
      contract.balance.principalYen -= payPrincipal;
      remaining -= payPrincipal;
      state.cashYen -= payPrincipal;
      paidTotal += payPrincipal;
      events.push(event('PrincipalPaid', closingMonthIndex, {
        contractId,
        amountYen: payPrincipal,
        reason: 'forced sale proceeds',
      }));
    }
  }
  // 3. Remaining proceeds prepay principal to restore the pool's capacity,
  // again oldest contract first.
  for (const contract of sortedContracts(state)) {
    if (remaining <= 0) break;
    if (contract.balance.status === 'closed' || contract.balance.status === 'defaulted') continue;
    if (contract.balance.principalYen <= 0) continue;
    const contractId = contract.terms.contractId;
    const payPrincipal = Math.min(remaining, contract.balance.principalYen);
    contract.balance.principalYen -= payPrincipal;
    remaining -= payPrincipal;
    state.cashYen -= payPrincipal;
    paidTotal += payPrincipal;
    events.push(event('PrincipalPaid', closingMonthIndex, {
      contractId,
      amountYen: payPrincipal,
      reason: 'forced sale proceeds',
    }));
  }
  return paidTotal;
}

interface WorkoutState {
  overdueYen: number;
  gapYen: number;
  requiredYen: number;
}

function workoutState(state: GameState, closingMonthIndex: number): WorkoutState {
  let overdueYen = 0;
  for (const contract of state.contracts) {
    if (contract.balance.status === 'closed' || contract.balance.status === 'defaulted') continue;
    overdueYen = safeAdd(overdueYen, contract.balance.unpaidInterestYen, 'overdue interest');
    if (closingMonthIndex >= contract.terms.maturityMonthIndex) {
      overdueYen = safeAdd(overdueYen, contract.balance.principalYen, 'overdue matured principal');
    }
  }
  const gapYen = Math.max(0, totalPoolDebt(state) - poolCapacityYen(state));
  return { overdueYen, gapYen, requiredYen: Math.max(overdueYen, gapYen) };
}

function forcedSaleNetAtPrice(state: GameState, qty: number, priceYen: number): number {
  const config = state.config;
  const gross = safeMul(qty, priceYen, 'forced sale sizing gross');
  const commission = mulDivCeilUnsigned(gross, config.fees.sellCommissionBp, BP, 'sizing sell commission');
  const tax = mulDivCeilUnsigned(gross, config.fees.sellTaxBp, BP, 'sizing sell tax');
  const forcedFee = mulDivCeilUnsigned(gross, config.settlement.forcedSaleFeeBp, BP, 'sizing forced fee');
  const charges = safeAdd(safeAdd(commission, tax, 'sizing sell charges'), forcedFee, 'sizing sell charges');
  return Math.max(0, gross - charges);
}

/**
 * Size a forced sale so that one order covers both the overdue amount and the
 * drop in pool capacity caused by removing the sold shares. Let h be the
 * discount*LTV fraction, f the total sell fee rate and p the current mark.
 * For q shares sold at p, net proceeds are about q*p*(1-f), while capacity
 * falls by about q*p*h. The post-sale gap is therefore
 *
 *   gap(q) ~= gap - q*p*(1-f-h).
 *
 * qGap covers the current pool gap; qOverdue covers overdue interest and
 * matured principal. The actual ladder may trade at lower prices and fees are
 * rounded up, so the caller always executes the order and rechecks; the bump
 * below only removes tiny residual rounding at the current mark.
 */
function forcedSaleSizingQty(state: GameState, closingMonthIndex: number): number {
  const workout = workoutState(state, closingMonthIndex);
  if (workout.requiredYen <= 0 || state.position.qty <= 0) return 0;
  const priceYen = state.market.priceYen;
  if (priceYen <= 0) return 0;
  const config = state.config;
  const feeRateBp = safeAdd(
    safeAdd(config.fees.sellCommissionBp, config.fees.sellTaxBp, 'forced sale fee rate'),
    config.settlement.forcedSaleFeeBp,
    'forced sale fee rate',
  );
  const netRetentionBp = BP - feeRateBp;
  if (netRetentionBp <= 0) return 0;

  const capacityLossPerValueBp = mulDivFloorUnsigned(config.loan.discountBp, config.loan.ltvBp, BP, 'capacity loss rate');
  let qty = 0;

  if (workout.overdueYen > 0) {
    const denominator = safeMul(priceYen, netRetentionBp, 'forced sale overdue sizing denominator');
    const qOverdue = mulDivCeilUnsigned(workout.overdueYen, BP, denominator, 'forced sale overdue sizing');
    qty = Math.max(qty, qOverdue);
  }
  if (workout.gapYen > 0) {
    const gapRetentionBp = netRetentionBp - capacityLossPerValueBp;
    if (gapRetentionBp > 0) {
      const denominator = safeMul(priceYen, gapRetentionBp, 'forced sale gap sizing denominator');
      const qGap = mulDivCeilUnsigned(workout.gapYen, BP, denominator, 'forced sale gap sizing');
      qty = Math.max(qty, qGap);
    }
  }
  if (qty <= 0) return 0;
  qty = Math.min(state.position.qty, Math.max(1, qty));

  // Exact fee ceilings and the integer capacity floors can leave a few yen of
  // residual compared with the fractional estimate. Bump the size until the
  // current mark would actually cure the pool; lower ladder prices are handled
  // by the normal execute -> revalue -> recheck loop in settleCreditMonth.
  const capacityNow = poolCapacityYen(state);
  while (qty < state.position.qty) {
    const capacityAfter = capacityForQtyAtPrice(state, state.position.qty - qty, priceYen);
    const capacityLoss = capacityNow - capacityAfter;
    const netProceeds = forcedSaleNetAtPrice(state, qty, priceYen);
    const overdueCovered = workout.overdueYen === 0 || netProceeds >= workout.overdueYen;
    const gapCovered = netProceeds >= safeAdd(workout.gapYen, capacityLoss, 'forced sale gap plus capacity loss');
    if (overdueCovered && gapCovered) break;
    qty += 1;
  }
  return qty;
}

function normalizeStatuses(state: GameState, closingMonthIndex: number): void {
  for (const contract of state.contracts) {
    const b = contract.balance;
    if (b.status === 'closed' || b.status === 'defaulted') continue;
    if (b.principalYen === 0 && b.unpaidInterestYen === 0) {
      b.status = 'closed';
    } else if (b.unpaidInterestYen > 0 || (closingMonthIndex >= contract.terms.maturityMonthIndex && b.principalYen > 0)) {
      b.status = 'delinquent';
    } else {
      b.status = 'active';
    }
  }
}

function markDefault(state: GameState, closingMonthIndex: number, events: EngineEvent[]): void {
  for (const contract of state.contracts) {
    if (contract.balance.status === 'closed') continue;
    if (contract.balance.principalYen === 0 && contract.balance.unpaidInterestYen === 0) {
      contract.balance.status = 'closed';
    } else {
      contract.balance.status = 'defaulted';
    }
  }
  state.ended = true;
  const worth = netWorthYen(state);
  state.endReason = worth < 0 ? 'BANKRUPTCY' : 'DEFAULT';
  events.push(event('Default', closingMonthIndex, {
    reason: state.endReason,
    cashYen: state.cashYen,
    positionQty: state.position.qty,
    poolDebtYen: totalPoolDebt(state),
    poolCapacityYen: poolCapacityYen(state),
    netWorthYen: worth,
    forcedSaleCount: state.forcedSaleCount,
  }));
}

/**
 * Close-month credit pipeline:
 *   accrue -> pay due from cash -> margin cash cure -> cash-first workout ->
 *   forced sales through the same auction -> revalue/recheck -> close or default.
 *
 * Any undercollateralization or delinquency which remains after cash has been
 * exhausted enters a forced-sale loop. Every successful iteration must fill at
 * least one share and reduce a pool claim; otherwise the loop terminates with
 * an explicit default rather than spinning. No loan-count or borrow-count cap
 * is part of the economics.
 */
export function settleCreditMonth(
  state: GameState,
  closingMonthIndex: number,
  events: EngineEvent[],
): MonthCreditResult {
  if (state.ended) throw new InvariantError('cannot settle credit in an ended game');
  let forcedSalesThisMonth = 0;

  accrueMonthlyInterest(state, closingMonthIndex, events);
  payScheduledFromCash(state, closingMonthIndex, events);
  applyMarginCashCure(state, closingMonthIndex, events);

  let initialWorkout = workoutState(state, closingMonthIndex);
  for (const contract of sortedContracts(state)) {
    if (contract.balance.status === 'closed' || contract.balance.status === 'defaulted') continue;
    const matured = closingMonthIndex >= contract.terms.maturityMonthIndex;
    if (contract.balance.unpaidInterestYen > 0 || (matured && contract.balance.principalYen > 0)) {
      contract.balance.status = 'delinquent';
    }
  }
  if (initialWorkout.requiredYen > 0) {
    events.push(event('MarginCall', closingMonthIndex, {
      overdueYen: initialWorkout.overdueYen,
      gapYen: initialWorkout.gapYen,
      requiredYen: initialWorkout.requiredYen,
      cashYen: state.cashYen,
      forcedSaleCount: state.forcedSaleCount,
    }));
  }

  const startingQty = state.position.qty;
  let iterations = 0;
  let defaulted = false;

  while (initialWorkout.requiredYen > 0) {
    if (iterations > startingQty + 4) {
      throw new InvariantError('workout exceeded the finite number of shares available; progress guard failed');
    }
    iterations += 1;

    // Cash is always tried again before another forced sale.
    applyMarginCashCure(state, closingMonthIndex, events);
    initialWorkout = workoutState(state, closingMonthIndex);
    if (initialWorkout.requiredYen <= 0) break;
    if (state.position.qty <= 0) break;

    const qtyToSell = forcedSaleSizingQty(state, closingMonthIndex);
    if (qtyToSell <= 0) break;

    const trade = executeLadderTrade(state, { side: 'sell', qty: qtyToSell, mode: 'forced' });
    if (trade.tradeEvent) events.push(trade.tradeEvent);
    if (trade.filledQty <= 0) break;
    forcedSalesThisMonth += 1;
    state.forcedSaleCount += 1;

    const take = Math.min(trade.netCashYen, state.cashYen, totalPoolDebt(state));
    const paid = payPoolFromCash(state, take, closingMonthIndex, events);
    if (paid <= 0) break;
    initialWorkout = workoutState(state, closingMonthIndex);
  }

  initialWorkout = workoutState(state, closingMonthIndex);
  if (initialWorkout.requiredYen > 0) {
    defaulted = true;
    markDefault(state, closingMonthIndex, events);
  } else {
    normalizeStatuses(state, closingMonthIndex);
    events.push(event('MonthCreditClosed', closingMonthIndex, {
      cashYen: state.cashYen,
      forcedSalesThisMonth,
      poolDebtYen: totalPoolDebt(state),
      poolCapacityYen: poolCapacityYen(state),
    }));
  }
  return { forcedSalesThisMonth, defaulted };
}
