import { describe, expect, it } from 'vitest';
import {
  createGame,
  dispatch,
  getView,
  poolAvailableYen,
  poolCapacityYen,
  poolDebtYen,
  quoteLandSale,
} from '../../../src/engine/multi/index';
import { highCashScenario, run } from './helpers';

describe('Stage B — Land market, shared collateral pools, products and cash-first margin calls', () => {
  it('buys and sells whole land parcels at current market price with no pending appraisal lock', () => {
    const scenario = highCashScenario();
    let state = createGame(scenario);
    const initialView = getView(state);
    expect(initialView.land).toHaveLength(8);
    const l001 = initialView.land.find((p) => p.parcelId === 'L-001')!;
    expect(l001.x).toBe(820);
    expect(l001.y).toBe(430);
    expect(l001.owned).toBe(false);

    // Buy L-001
    state = run(state, { type: 'BuyLand', parcelId: 'L-001' }).state;
    expect(state.land['L-001']!.owned).toBe(true);
    expect(state.land['L-001']!.costYen).toBe(l001.marketValueYen);

    // Double buy is rejected atomically
    const dup = dispatch(state, { commandId: 'buy-l1-dup', type: 'BuyLand', parcelId: 'L-001' });
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.error.code).toBe('LAND_ALREADY_OWNED');

    // Advance one month: land revalues to referenceValuesYen[0]
    state = run(state, { type: 'AdvanceMonth' }).state;
    const expectedMarketValue = scenario.landParcels.find((p) => p.id === 'L-001')!.referenceValuesYen[0]!;
    expect(state.land['L-001']!.marketValueYen).toBe(expectedMarketValue);

    // Rent income was paid at month close
    const lastReport = state.reports[0]!;
    expect(lastReport.rentIncomeYen).toBeGreaterThan(0);

    // Sell via B-003 service: maps to land sale, creates NO loan contract
    const quote = quoteLandSale(state, 'L-001');
    const cashBefore = state.cashYen;
    const contractsBefore = state.contracts.length;
    state = run(state, { type: 'ExecuteService', productId: 'B-003', parcelId: 'L-001' }).state;
    expect(state.land['L-001']!.owned).toBe(false);
    expect(state.land['L-001']!.costYen).toBe(0);
    expect(state.cashYen).toBe(cashBefore + quote.netProceedsYen);
    expect(state.contracts.length).toBe(contractsBefore);
  });

  it('isolates stockPool and landPool, rejects B-003 as a loan, and preserves contract terms across products', () => {
    const scenario = highCashScenario();
    let state = createGame(scenario);

    // B-003 is a service, not a loan
    const badBorrow = dispatch(state, { commandId: 'borrow-b003', type: 'Borrow', productId: 'B-003', amountYen: 100_000 });
    expect(badBorrow.ok).toBe(false);
    if (!badBorrow.ok) expect(badBorrow.error.code).toBe('NOT_A_LOAN_PRODUCT');

    // Own-company shares are already eligible for the stock pool; land still has 0 capacity.
    expect(poolCapacityYen(state, 'stock')).toBeGreaterThan(0);
    expect(poolCapacityYen(state, 'land')).toBe(0);

    // Buy stock S-001 and land L-006
    const stockPoolBeforeBuy = poolCapacityYen(state, 'stock');
    state = run(state, { type: 'BuyAsset', assetId: 'S-001', qty: 100 }).state;
    expect(poolCapacityYen(state, 'stock')).toBeGreaterThan(stockPoolBeforeBuy);
    state = run(state, { type: 'BuyLand', parcelId: 'L-006' }).state;

    const stockCap = poolCapacityYen(state, 'stock');
    const landCap = poolCapacityYen(state, 'land');
    expect(stockCap).toBeGreaterThan(0);
    expect(landCap).toBeGreaterThan(0);

    // Borrow from B-004 (stock pool)
    const borrowStock = Math.min(1_000_000, poolAvailableYen(state, 'stock'));
    state = run(state, { type: 'Borrow', productId: 'B-004', amountYen: borrowStock }).state;
    expect(poolDebtYen(state, 'stock')).toBe(borrowStock);
    // Land pool must stay completely untouched!
    expect(poolDebtYen(state, 'land')).toBe(0);
    expect(poolAvailableYen(state, 'land')).toBe(landCap);

    // Borrow from B-002 (land pool)
    const borrowLand = Math.min(1_000_000, poolAvailableYen(state, 'land'));
    state = run(state, { type: 'Borrow', productId: 'B-002', amountYen: borrowLand }).state;
    expect(poolDebtYen(state, 'land')).toBe(borrowLand);

    // Check product spreads frozen in contracts: B-004 = policy 360 + 50 = 410bp; B-002 = policy 360 + 0 = 360bp
    const b4Contracts = state.contracts.filter((c) => c.terms.productId === 'B-004');
    const b2Contracts = state.contracts.filter((c) => c.terms.productId === 'B-002');
    expect(b4Contracts.length).toBeGreaterThan(0);
    expect(b2Contracts.length).toBeGreaterThan(0);
    for (const c of b4Contracts) expect(c.terms.annualRateBp).toBe(410);
    for (const c of b2Contracts) expect(c.terms.annualRateBp).toBe(360);

    // Single-contract repay touches only that contract
    const target = b4Contracts[0]!;
    const otherSnapshot = structuredClone(b2Contracts[0]!);
    const repayAmt = Math.min(100_000, target.balance.principalYen);
    state = run(state, { type: 'Repay', contractId: target.terms.contractId, amountYen: repayAmt }).state;
    const afterTarget = state.contracts.find((c) => c.terms.contractId === target.terms.contractId)!;
    const afterOther = state.contracts.find((c) => c.terms.contractId === otherSnapshot.terms.contractId)!;
    expect(afterTarget.balance.principalYen).toBe(target.balance.principalYen - repayAmt);
    expect(afterOther).toEqual(otherSnapshot);
  });

  it('cures a margin breach with cash first (0 forced sales) when cash is sufficient', () => {
    const scenario = highCashScenario(10_000_000_000, (draft) => {
      // Force Act 1 turn 1 to slash land LTV sharply so a breach occurs at close
      draft.policyByTurn[1] = {
        ...draft.policyByTurn[1],
        landPoolLtvBp: 1000,
      };
    });
    let state = createGame(scenario);
    state = run(state, { type: 'BuyLand', parcelId: 'L-005' }).state;
    const borrowAmt = Math.floor(poolAvailableYen(state, 'land') * 0.9);
    state = run(state, { type: 'Borrow', productId: 'B-002', amountYen: borrowAmt }).state;

    // Advance turn 0 -> turn 1 (breach cured by abundant cash, 0 forced sales)
    state = run(state, { type: 'AdvanceMonth' }).state;
    state = run(state, { type: 'AdvanceMonth' }).state;
    expect(state.forcedSaleCount).toBe(0);
    expect(state.ended).toBe(false);
    expect(state.land['L-005']!.owned).toBe(true);
    expect(state.cashYen).toBeGreaterThanOrEqual(0);
  });
});
