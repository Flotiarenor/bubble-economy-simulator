import { describe, expect, it } from 'vitest';
import { dispatch, getView, validateState } from '../../src/engine/game';
import type { Command, GameState, MonthReport } from '../../src/engine/types';
import { buyWithBudget, flatReferenceConfig, makeConfig, newGame, run, tryRun } from './helpers';

function reportOf(state: GameState): MonthReport {
  const report = state.monthReports[state.monthReports.length - 1];
  if (!report) throw new Error('no report');
  return report;
}

function eventsOfType(events: MonthReport['events'], type: string): MonthReport['events'] {
  return events.filter((e) => e.type === type);
}

describe('monthly credit settlement', () => {
  it('accrues monthly interest and pays it from cash without any forced sale when cash is sufficient', () => {
    const config = flatReferenceConfig(new Array(4).fill(800), (c) => { c.initialCashYen = 3_000_000; });
    let state = newGame(config);
    state = run(state, { type: 'BuyStock', qty: 1000 }).state;
    state = run(state, { type: 'Borrow', amountYen: 100_000 }).state;
    const before = getView(state);
    const closed = run(state, { type: 'AdvanceMonth' });
    const after = getView(closed.state);
    const report = reportOf(closed.state);
    expect(eventsOfType(report.events, 'InterestAccrued')[0]?.details.amountYen).toBe(542);
    expect(eventsOfType(report.events, 'InterestPaid')[0]?.details.amountYen).toBe(542);
    expect(eventsOfType(report.events, 'ForcedSaleFilled')).toHaveLength(0);
    expect(report.forcedSalesThisMonth).toBe(0);
    expect(after.forcedSaleCount).toBe(0);
    expect(after.cashYen).toBe(before.cashYen - 542);
    expect(after.unpaidInterestYen).toBe(0);
    expect(after.contracts[0]!.principalYen).toBe(100_000);
    expect(after.contracts[0]!.status).toBe('active');
    expect(after.poolDebtYen).toBeLessThanOrEqual(after.poolCapacityYen);
    validateState(closed.state);
  });

  it('uses available cash to cure an undercollateralized pool before any forced sale; cash enough means zero sales', () => {
    // Next reference halves: capacity can no longer cover a 300k principal.
    // The player deliberately kept cash by borrowing without buying more.
    const config = flatReferenceConfig([800, 400, 400, 400], (c) => { c.initialCashYen = 3_000_000; });
    let state = newGame(config);
    state = run(state, { type: 'BuyStock', qty: 1000 }).state;
    state = run(state, { type: 'Borrow', amountYen: 300_000 }).state;
    const termsBefore = structuredClone(state.contracts.map((c) => c.terms));
    const before = getView(state);
    const closed = run(state, { type: 'AdvanceMonth' });
    const after = getView(closed.state);
    const report = reportOf(closed.state);

    expect(report.forcedSalesThisMonth).toBe(0);
    expect(after.forcedSaleCount).toBe(0);
    expect(eventsOfType(report.events, 'ForcedSaleFilled')).toHaveLength(0);
    expect(eventsOfType(report.events, 'MarginCall')).toHaveLength(0);
    const cure = eventsOfType(report.events, 'CashCureApplied');
    expect(cure).toHaveLength(1);
    expect(Number(cure[0]?.details.amountYen)).toBeGreaterThan(0);
    expect(eventsOfType(report.events, 'PrincipalPaid').some((e) => e.details.reason === 'margin cash cure')).toBe(true);
    expect(after.cashYen).toBeLessThan(before.cashYen);
    expect(after.cashYen).toBeGreaterThan(0);
    expect(after.poolDebtYen).toBeLessThanOrEqual(after.poolCapacityYen);
    expect(after.poolCapacityYen).toBeLessThan(before.poolCapacityYen);
    expect(after.contracts[0]!.principalYen).toBeLessThan(300_000);
    expect(after.contracts[0]!.status).toBe('active');
    expect(closed.state.contracts.map((c) => c.terms)).toEqual(termsBefore);
    validateState(closed.state);
  });

  it('allows interest to go overdue when cash is exhausted, then liquidates collateral through the shared ladder', () => {
    const config = flatReferenceConfig([800, 800, 800], (c) => {
      c.initialCashYen = 1_000_000;
      c.loan.annualRateBp = 6000; // deliberately high test rate to force a first-close shortfall
    });
    let state = newGame(config);
    state = run(state, { type: 'BuyStock', qty: 1000 }).state;
    state = run(state, { type: 'Borrow', amountYen: getView(state).availableBorrowingYen }).state;
    state = buyWithBudget(state, getView(state).cashYen - 500);
    const before = getView(state);
    expect(before.cashYen).toBeLessThan(monthlyInterestEstimate(state)); // setup sanity
    const closed = tryRun(state, { type: 'AdvanceMonth' });
    expect(closed.ok).toBe(true);
    if (!closed.ok) throw new Error(closed.error.message);
    const after = getView(closed.state);
    const report = reportOf(closed.state);
    expect(after.ended).toBe(false);
    expect(after.cashYen).toBeGreaterThanOrEqual(0);
    expect(eventsOfType(report.events, 'InterestAccrued')).toHaveLength(1);
    expect(eventsOfType(report.events, 'InterestUnpaid').length).toBeGreaterThan(0);
    expect(eventsOfType(report.events, 'MarginCall')).toHaveLength(1);
    const forced = eventsOfType(report.events, 'ForcedSaleFilled');
    // One gap-aware order pays the overdue amount; the next close is checked again.
    expect(forced).toHaveLength(1);
    expect(report.forcedSalesThisMonth).toBe(forced.length);
    expect(after.forcedSaleCount).toBe(report.forcedSalesThisMonth);
    expect(after.poolDebtYen).toBeLessThanOrEqual(after.poolCapacityYen);
    expect(after.unpaidInterestYen).toBe(0);
    expect(after.positionQty).toBeLessThan(before.positionQty);
    // allocation of forced sale proceeds: unpaid interest is paid before principal
    expect(eventsOfType(report.events, 'InterestPaid').some((e) => e.details.source === 'forced sale proceeds')).toBe(true);
    validateState(closed.state);
  });

  it('sizes each gap into one main order plus at most a tiny cleanup, and rechecks across consecutive falling months', () => {
    const config = flatReferenceConfig([800, 800, 640, 560, 500, 450, 400], (c) => { c.initialCashYen = 1_200_000; });
    let state = newGame(config);
    state = run(state, { type: 'BuyStock', qty: 1000 }).state;
    let forcedMonths = 0;
    let observedLargeThenTiny = false;
    for (let month = 0; month < 4; month++) {
      const beforeView = getView(state);
      const amount = Math.floor(beforeView.availableBorrowingYen * 0.98);
      if (amount >= 1000) state = run(state, { type: 'Borrow', amountYen: amount }).state;
      state = buyWithBudget(state, getView(state).cashYen - 1000);
      const contractsBefore = structuredClone(state.contracts.map((c) => c.terms));
      const closed = run(state, { type: 'AdvanceMonth' });
      state = closed.state;
      const report = reportOf(state);
      const forced = eventsOfType(report.events, 'ForcedSaleFilled');
      expect(state.contracts.map((c) => c.terms)).toEqual(contractsBefore);
      if (forced.length > 0) {
        forcedMonths += 1;
        const refresh = eventsOfType(report.events, 'MarketStepRefreshed')[0];
        expect(refresh).toBeDefined();
        // Gap-aware sizing turns what used to be 8-9 tiny orders in the crash
        // demo into one main order plus at most one small cleanup order.
        expect(forced.length).toBeLessThanOrEqual(2);
        const quantities = forced.map((event) => Number(event.details.qty));
        expect(quantities[0]).toBeGreaterThan(200);
        if (quantities.length === 2) {
          expect(quantities[1]).toBeLessThanOrEqual(10);
          expect(quantities[0]! / quantities[1]!).toBeGreaterThan(20);
          observedLargeThenTiny = true;
        }
        expect(report.closingPriceYen).toBeLessThan(Number(refresh?.details.priceYen));
        expect(forced.length).toBe(report.forcedSalesThisMonth);
        expect(getView(state).cashYen).toBeGreaterThanOrEqual(0);
        expect(report.poolDebtYen).toBeLessThanOrEqual(report.poolCapacityYen);
        expect(getView(state).ended).toBe(false);
        expect(state.contracts.length).toBeGreaterThanOrEqual(2);
        expect(contractsBefore.length).toBeGreaterThanOrEqual(2);
        validateState(state);
      } else {
        expect(getView(state).ended).toBe(false);
      }
    }
    // Consecutive reference falls still trigger fresh margin checks every month.
    expect(forcedMonths).toBeGreaterThanOrEqual(2);
    expect(observedLargeThenTiny).toBe(true);
    // Four fills in the old 16-fill crash demo: two large orders plus two tiny cleanups.
    expect(getView(state).forcedSaleCount).toBeLessThanOrEqual(forcedMonths * 2);
  });

  it('ends explicitly in bankruptcy when no bid exists at the price floor and the gap cannot be cured', () => {
    const config = flatReferenceConfig([800, 1], (c) => { c.initialCashYen = 5_000_000; });
    let state = newGame(config);
    state = run(state, { type: 'BuyStock', qty: 3000 }).state;
    state = run(state, { type: 'Borrow', amountYen: getView(state).availableBorrowingYen }).state;
    state = buyWithBudget(state, getView(state).cashYen);
    const closed = tryRun(state, { type: 'AdvanceMonth' });
    expect(closed.ok).toBe(true);
    if (!closed.ok) throw new Error(closed.error.message);
    const after = getView(closed.state);
    expect(after.ended).toBe(true);
    expect(['BANKRUPTCY', 'DEFAULT']).toContain(after.endReason);
    expect(after.endReason).toBe('BANKRUPTCY');
    expect(after.cashYen).toBe(0);
    expect(after.priceYen).toBe(1);
    expect(after.poolDebtYen).toBeGreaterThan(0);
    expect(after.poolDebtYen).toBeGreaterThan(after.poolCapacityYen);
    expect(after.netWorthYen).toBeLessThan(0);
    const report = reportOf(closed.state);
    expect(eventsOfType(report.events, 'Default')).toHaveLength(1);
    expect(after.contracts.every((c) => c.status === 'defaulted')).toBe(true);
    validateState(closed.state);
    // No further commands after a terminal default.
    const afterEnd = dispatch(closed.state, { commandId: 'after-end', type: 'BuyStock', qty: 1 });
    expect(afterEnd.ok).toBe(false);
    if (!afterEnd.ok) expect(afterEnd.error.code).toBe('GAME_OVER');
  });

  it('never permits negative cash or a stale undercollateralized contract at a healthy close', () => {
    const config = flatReferenceConfig([800, 800, 640, 560, 500], (c) => { c.initialCashYen = 2_000_000; });
    let state = newGame(config);
    state = run(state, { type: 'BuyStock', qty: 1500 }).state;
    for (let i = 0; i < 5; i++) {
      const view = getView(state);
      const amount = Math.floor(view.availableBorrowingYen * 0.7);
      if (amount > 1000) state = run(state, { type: 'Borrow', amountYen: amount }).state;
      state = buyWithBudget(state, getView(state).cashYen - 10_000);
      const closed = tryRun(state, { type: 'AdvanceMonth' });
      expect(closed.ok).toBe(true);
      if (!closed.ok) break;
      state = closed.state;
      const after = getView(state);
      expect(after.cashYen).toBeGreaterThanOrEqual(0);
      if (after.ended) break;
      expect(after.poolDebtYen).toBeLessThanOrEqual(after.poolCapacityYen);
      expect(after.unpaidInterestYen).toBe(0);
      validateState(state);
    }
  });
});

function monthlyInterestEstimate(state: GameState): number {
  // Independent test oracle for one close at the frozen contract rate.
  let total = 0;
  for (const c of state.contracts) {
    if (c.balance.status === 'closed') continue;
    total += Math.round((c.balance.principalYen * c.terms.annualRateBp) / (10_000 * 12));
  }
  return total;
}
