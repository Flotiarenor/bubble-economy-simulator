import { describe, expect, it } from 'vitest';
import { monthlyInterestYen, poolCapacityYen, totalPoolDebt } from '../../src/engine/credit';
import { dispatch, getView, validateState } from '../../src/engine/game';
import { buyWithBudget, flatReferenceConfig, newGame, run, tryRun } from './helpers';

const flat = (n = 4) => new Array(n).fill(800) as number[];

describe('loan contracts and shared collateral pool', () => {
  it('computes monthly interest as one twelfth of the fixed annual rate, rounded to the yen once', () => {
    expect(monthlyInterestYen(100_000, 650)).toBe(542);
    expect(monthlyInterestYen(300_000, 650)).toBe(1625);
    expect(monthlyInterestYen(384_960, 2000)).toBe(6416);
    expect(monthlyInterestYen(0, 650)).toBe(0);
  });

  it('keeps every contract term immutable and confines repayments to the specified contract', () => {
    const config = flatReferenceConfig(flat(), (c) => { c.initialCashYen = 3_000_000; });
    let state = newGame(config);
    state = run(state, { type: 'BuyStock', qty: 1000 }).state;
    const first = run(state, { type: 'Borrow', amountYen: 100_000 });
    state = first.state;
    const second = run(state, { type: 'Borrow', amountYen: 100_000 });
    state = second.state;

    const termsBefore = structuredClone(state.contracts.map((contract) => contract.terms));
    expect(termsBefore).toHaveLength(2);
    const firstId = termsBefore[0]!.contractId;
    const secondId = termsBefore[1]!.contractId;

    state = run(state, { type: 'Repay', contractId: firstId, amountYen: 50_000 }).state;
    expect(state.contracts[0]!.balance.principalYen).toBe(50_000);
    expect(state.contracts[1]!.balance.principalYen).toBe(100_000);
    expect(state.contracts[1]!.balance.unpaidInterestYen).toBe(0);
    expect(state.contracts.map((c) => c.terms)).toEqual(termsBefore);

    state = run(state, { type: 'Repay', contractId: secondId, amountYen: 100_000 }).state;
    expect(state.contracts[0]!.balance.principalYen).toBe(50_000);
    expect(state.contracts[0]!.balance.status).not.toBe('closed');
    expect(state.contracts[1]!.balance.status).toBe('closed');
    expect(state.contracts[1]!.balance.principalYen).toBe(0);
    // Repaying contract 2 did not rewrite contract 1's frozen terms, rate, term or pool.
    expect(state.contracts[0]!.terms).toEqual(termsBefore[0]);
    expect(state.contracts[1]!.terms).toEqual(termsBefore[1]);
    validateState(state);
  });

  it('rejects repayment of another contract or a forged amount atomically', () => {
    let state = newGame(flatReferenceConfig(flat(), (c) => { c.initialCashYen = 3_000_000; }));
    state = run(state, { type: 'BuyStock', qty: 1000 }).state;
    state = run(state, { type: 'Borrow', amountYen: 200_000 }).state;
    const snapshot = structuredClone(state);
    const tooMuch = dispatch(state, { commandId: 'too-much', type: 'Repay', contractId: state.contracts[0]!.terms.contractId, amountYen: 200_001 });
    expect(tooMuch.ok).toBe(false);
    const unknown = tryRun(state, { type: 'Repay', contractId: 'L-999999', amountYen: 1000 });
    expect(unknown.ok).toBe(false);
    expect(state).toEqual(snapshot);
  });

  it('enforces pool capacity exactly on borrowing and leaves state unchanged on rejection', () => {
    let state = newGame(flatReferenceConfig(flat(), (c) => { c.initialCashYen = 3_000_000; }));
    state = run(state, { type: 'BuyStock', qty: 1000 }).state;
    const capacity = poolCapacityYen(state);
    expect(capacity).toBeGreaterThan(0);
    expect(totalPoolDebt(state)).toBe(0);
    const snapshot = structuredClone(state);

    const overBorrow = dispatch(state, { commandId: 'over-borrow', type: 'Borrow', amountYen: capacity + 1 });
    expect(overBorrow.ok).toBe(false);
    if (!overBorrow.ok) expect(overBorrow.error.code).toBe('INSUFFICIENT_COLLATERAL');
    expect(state).toEqual(snapshot);

    state = run(state, { type: 'Borrow', amountYen: capacity }).state;
    expect(totalPoolDebt(state)).toBe(capacity);
    expect(poolCapacityYen(state)).toBe(capacity);
    expect(getView(state).availableBorrowingYen).toBe(0);

    const oneMore = tryRun(state, { type: 'Borrow', amountYen: 1 });
    expect(oneMore.ok).toBe(false);
    if (!oneMore.ok) expect(oneMore.error.code).toBe('INSUFFICIENT_COLLATERAL');
  });

  it('revalues the collateral pool immediately after a price-moving buy and can borrow more', () => {
    let state = newGame(flatReferenceConfig(flat(), (c) => { c.initialCashYen = 6_000_000; }));
    state = run(state, { type: 'BuyStock', qty: 1000 }).state;
    state = run(state, { type: 'Borrow', amountYen: 100_000 }).state;
    const before = getView(state);
    const bought = run(state, { type: 'BuyStock', qty: 5000 });
    const after = getView(bought.state);
    expect(after.priceYen).toBeGreaterThan(before.priceYen);
    expect(after.poolCapacityYen).toBeGreaterThan(before.poolCapacityYen);
    expect(after.availableBorrowingYen).toBeGreaterThan(before.availableBorrowingYen);
    // Capacity is derived from the immediate last mark, not a lagged/last-month appraisal.
    expect(after.poolCapacityYen).toBe(poolCapacityYen(bought.state));
    expect(after.poolCapacityYen).toBeGreaterThan(0);
  });

  it('rejects a voluntary sale whose own price impact would leave the pool undercollateralized', () => {
    let state = newGame(flatReferenceConfig(flat(), (c) => { c.initialCashYen = 3_000_000; }));
    state = run(state, { type: 'BuyStock', qty: 1000 }).state;
    state = run(state, { type: 'Borrow', amountYen: getView(state).availableBorrowingYen }).state;
    const snapshot = structuredClone(state);
    const sell = dispatch(state, { commandId: 'sell-while-maxed', type: 'SellStock', qty: 1 });
    expect(sell.ok).toBe(false);
    if (!sell.ok) expect(sell.error.code).toBe('COLLATERAL_SHORTFALL');
    expect(state).toEqual(snapshot);

    state = run(state, { type: 'Repay', contractId: state.contracts[0]!.terms.contractId, amountYen: 100_000 }).state;
    const sold = run(state, { type: 'SellStock', qty: 1 });
    expect(sold.receipt.summary.qtyFilled).toBe(1);
    expect(getView(sold.state).positionQty).toBe(999);
    expect(totalPoolDebt(sold.state)).toBeLessThanOrEqual(poolCapacityYen(sold.state));
  });

  it('starts and then bounds the borrow-buy-price-capacity loop without any loan-count rule', () => {
    const config = flatReferenceConfig(new Array(8).fill(800), (c) => { c.initialCashYen = 1_200_000; });
    let state = newGame(config);
    state = run(state, { type: 'BuyStock', qty: 1000 }).state;
    const initial = getView(state);
    let rounds = 0;
    for (; rounds < 50; rounds++) {
      const before = getView(state);
      const amount = Math.floor(before.availableBorrowingYen * 0.98);
      if (amount < 1000) break;
      const borrowed = tryRun(state, { type: 'Borrow', amountYen: amount });
      if (!borrowed.ok) break;
      state = borrowed.state;
      const cashView = getView(state);
      const next = buyWithBudget(state, cashView.cashYen - 1000);
      if (next === state) break;
      state = next;
      expect(getView(state).priceYen).toBeGreaterThanOrEqual(before.priceYen);
      expect(getView(state).poolDebtYen).toBeLessThanOrEqual(getView(state).poolCapacityYen);
    }
    const final = getView(state);
    expect(rounds).toBeGreaterThan(3);
    expect(rounds).toBeLessThan(50);
    expect(final.priceYen).toBeGreaterThan(initial.priceYen);
    expect(final.poolDebtYen).toBeGreaterThan(initial.poolDebtYen);
    expect(final.poolCapacityYen).toBeGreaterThan(initial.poolCapacityYen);
    expect(final.poolDebtYen).toBeLessThanOrEqual(final.poolCapacityYen);
    expect(final.ended).toBe(false);
  });
});
