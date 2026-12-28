import { describe, expect, it } from 'vitest';
import {
  computeNetWorthYen,
  computeReportedNetWorthYen,
  createGame,
  deserializeState,
  dispatch,
  getView,
  ownSharePriceYen,
  poolAvailableYen,
  poolCapacityYen,
  poolDebtYen,
  serializeState,
  validateScenario,
  validateState,
} from '../../../src/engine/multi/index';
import type { MultiCommand, MultiGameState } from '../../../src/engine/multi/index';
import { cloneLegacyScenario, run, tryRun } from './helpers';

function advance(state: MultiGameState, times: number): MultiGameState {
  let current = state;
  for (let i = 0; i < times; i++) current = run(current, { type: 'AdvanceMonth' }).state;
  return current;
}

function noIncomeScenario() {
  return cloneLegacyScenario((scenario) => {
    for (const policy of scenario.policyByTurn) policy.rentYieldAnnualBp = 0;
  });
}

describe('Own company equity — fixed shares, secondary trades and land revaluation', () => {
  it('starts with 80/20 ownership, derives the share price from reported net worth, and keeps own equity out of NAV/index', () => {
    validateScenario(cloneLegacyScenario());
    const state = createGame(cloneLegacyScenario());
    const view = getView(state);

    expect(state.company).toEqual({ playerShares: 80_000, lastOwnShareTradeTurnIndex: -1 });
    expect(view.company.totalShares).toBe(100_000);
    expect(view.company.playerShares).toBe(80_000);
    expect(view.company.externalShares).toBe(20_000);
    expect(view.company.playerStakeBp).toBe(8000);
    expect(computeReportedNetWorthYen(state)).toBe(10_000_000);
    expect(view.company.reportedNetWorthYen).toBe(10_000_000);
    expect(view.company.sharePriceYen).toBe(100);
    expect(view.company.marketCapYen).toBe(10_000_000);
    expect(view.company.playerStakeValueYen).toBe(8_000_000);
    expect(computeNetWorthYen(state)).toBe(10_000_000);
    expect(view.stockIndexPoints).toBeGreaterThan(0);
    expect(view.pools.stock.capacityYen).toBeGreaterThan(0);
  });

  it('accepts own-company shares as stock-pool collateral for B-004', () => {
    let state = createGame(cloneLegacyScenario());
    const view = getView(state);
    expect(view.pools.stock.collateralValueYen).toBeGreaterThan(0);
    expect(view.pools.stock.capacityYen).toBeGreaterThan(0);
    const amountYen = Math.min(2_000_000, poolAvailableYen(state, 'stock'));
    state = run(state, { type: 'Borrow', productId: 'B-004', amountYen }).state;
    expect(poolDebtYen(state, 'stock')).toBe(amountYen);
    expect(state.contracts.some((contract) => contract.terms.productId === 'B-004')).toBe(true);
    expect(getView(state).pools.stock.debtYen).toBe(amountYen);
  });

  it('force-sells own shares when the stock pool is breached and cash is insufficient', () => {
    const scenario = cloneLegacyScenario((draft) => {
      draft.policyByTurn[1] = {
        ...draft.policyByTurn[1],
        stockPoolLtvBp: 1000,
      };
    });
    let state = createGame(scenario);
    const amountYen = poolAvailableYen(state, 'stock');
    state = run(state, { type: 'Borrow', productId: 'B-004', amountYen }).state;
    state = run(state, { type: 'BuyLand', parcelId: 'L-005' }).state;
    const sharesBefore = state.company.playerShares;
    const outcome = run(state, { type: 'AdvanceMonth' });
    state = outcome.state;

    expect(sharesBefore).toBe(80_000);
    expect(state.forcedSaleCount).toBeGreaterThan(0);
    expect(state.company.playerShares).toBeLessThan(sharesBefore);
    expect(outcome.receipt.events.some((event) => event.type === 'OwnSharesForcedSold')).toBe(true);
    expect(state.cashYen).toBeGreaterThanOrEqual(0);
    expect(() => validateState(state)).not.toThrow();
  });

  it('sells own shares once per turn, charges the scenario sell tax, and raises the next price through company cash', () => {
    let state = createGame(cloneLegacyScenario());
    const indexBefore = getView(state).stockIndexPoints;
    const stockPoolBefore = getView(state).pools.stock;

    const first = run(state, { type: 'SellOwnShares', qty: 10_000 });
    state = first.state;
    expect(state.cashYen).toBe(10_000_000 + 1_000_000 - 10_000);
    expect(state.company.playerShares).toBe(70_000);
    expect(getView(state).company.externalShares).toBe(30_000);
    expect(getView(state).company.sharePriceYen).toBe(109);
    expect(getView(state).company.tradedThisTurn).toBe(true);
    expect(computeReportedNetWorthYen(state)).toBe(state.cashYen);
    expect(getView(state).stockIndexPoints).toBe(indexBefore);
    const stockPoolAfter = getView(state).pools.stock;
    expect(stockPoolAfter.capacityYen).toBeLessThan(stockPoolBefore.capacityYen);
    expect(stockPoolAfter.collateralValueYen).toBeLessThan(stockPoolBefore.collateralValueYen);

    const blocked = tryRun(state, { type: 'SellOwnShares', qty: 1 });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.error.code).toBe('OWN_SHARE_TRADE_USED');
    expect(blocked.state).toBe(state);

    const nextTurn = run(state, { type: 'AdvanceMonth' }).state;
    expect(getView(nextTurn).company.tradedThisTurn).toBe(false);
    const second = run(nextTurn, { type: 'SellOwnShares', qty: 1_000 });
    expect(second.state.company.playerShares).toBe(69_000);
  });

  it('has no 50% control floor and allows buying back shares at the current derived price', () => {
    let state = createGame(cloneLegacyScenario());
    state = run(state, { type: 'SellOwnShares', qty: 80_000 }).state;
    expect(state.company.playerShares).toBe(0);
    expect(getView(state).company.externalShares).toBe(100_000);
    expect(getView(state).company.sharePriceYen).toBe(179);
    expect(state.cashYen).toBe(10_000_000 + 8_000_000 - 80_000);

    const nextTurn = run(state, { type: 'AdvanceMonth' }).state;
    const cannotSellMore = tryRun(nextTurn, { type: 'SellOwnShares', qty: 1 });
    expect(cannotSellMore.ok).toBe(false);
    if (!cannotSellMore.ok) expect(cannotSellMore.error.code).toBe('INSUFFICIENT_OWN_SHARES');
    const bought = run(nextTurn, { type: 'BuyOwnShares', qty: 10_000 });
    state = bought.state;
    expect(state.company.playerShares).toBe(10_000);
    expect(state.cashYen).toBe(17_920_000 - 1_790_000);
    expect(getView(state).company.sharePriceYen).toBe(161);
  });

  it('charges the buy commission and supports idempotent command replay', () => {
    const scenario = cloneLegacyScenario((draft) => {
      draft.fees.buyCommissionBp = 100;
    });
    let state = createGame(scenario);
    const command: MultiCommand = {
      commandId: 'own-buy-idem',
      type: 'BuyOwnShares',
      qty: 10_000,
      expectedRevision: 0,
    };
    const first = dispatch(state, command);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    state = first.state;
    expect(state.cashYen).toBe(10_000_000 - 1_000_000 - 10_000);
    expect(state.company.playerShares).toBe(90_000);
    expect(getView(state).company.sharePriceYen).toBe(89);

    const replay = dispatch(state, command, state.revision - 1);
    expect(replay.ok).toBe(true);
    if (replay.ok) {
      expect(replay.state).toBe(state);
      expect(replay.receipt).toBe(first.receipt);
    }

    const conflict = dispatch(state, { ...command, qty: 10_001 });
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) expect(conflict.error.code).toBe('COMMAND_ID_CONFLICT');
  });

  it('revalues land into the company book only after T+1 notice and T+2 effective turn', () => {
    let state = createGame(noIncomeScenario());
    state = run(state, { type: 'BuyLand', parcelId: 'L-001' }).state;
    state = advance(state, 20);

    const parcel = state.land['L-001']!;
    expect(parcel.owned).toBe(true);
    expect(parcel.marketValueYen).toBeGreaterThan(parcel.costYen);
    expect(parcel.reportedValueYen).toBe(parcel.costYen);
    const priceBefore = getView(state).company.sharePriceYen;
    const cashBefore = state.cashYen;
    const marketNavBefore = computeNetWorthYen(state);
    const reportedNavBefore = computeReportedNetWorthYen(state);
    const landCapacityBefore = poolCapacityYen(state, 'land');
    const lockedValue = parcel.marketValueYen;

    const revalued = run(state, { type: 'RevalueLand', parcelId: 'L-001' });
    state = revalued.state;
    expect(state.company.lastOwnShareTradeTurnIndex).toBe(-1);
    expect(state.land['L-001']!.pendingRevaluationValueYen).toBe(lockedValue);
    expect(state.land['L-001']!.pendingRevaluationEffectiveTurnIndex).toBe(22);
    expect(state.land['L-001']!.reportedValueYen).toBe(parcel.costYen);
    expect(state.cashYen).toBe(cashBefore);
    expect(computeReportedNetWorthYen(state)).toBe(reportedNavBefore);
    expect(getView(state).company.sharePriceYen).toBe(priceBefore);
    expect(computeNetWorthYen(state)).toBe(marketNavBefore);
    expect(poolCapacityYen(state, 'land')).toBe(landCapacityBefore);

    const duplicate = tryRun(state, { type: 'RevalueLand', parcelId: 'L-001' });
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) expect(duplicate.error.code).toBe('REVALUATION_PENDING');

    state = run(state, { type: 'AdvanceMonth' }).state; // T+1: notice turn
    expect(state.turnIndex).toBe(21);
    expect(state.land['L-001']!.pendingRevaluationValueYen).toBe(lockedValue);
    expect(state.land['L-001']!.reportedValueYen).toBe(parcel.costYen);
    expect(getView(state).company.sharePriceYen).toBe(priceBefore);

    const closeReceipt = run(state, { type: 'AdvanceMonth' }); // T+1 -> T+2 applies
    state = closeReceipt.state;
    expect(state.turnIndex).toBe(22);
    expect(state.land['L-001']!.pendingRevaluationValueYen).toBe(0);
    expect(state.land['L-001']!.pendingRevaluationEffectiveTurnIndex).toBe(-1);
    expect(state.land['L-001']!.reportedValueYen).toBe(lockedValue);
    expect(closeReceipt.receipt.events.some((event) => event.type === 'LandRevaluationApplied')).toBe(true);
    expect(getView(state).company.sharePriceYen).toBeGreaterThan(priceBefore);
    expect(getView(state).company.sharePriceYen).toBe(ownSharePriceYen(state));
    expect(state.reports[21]!.land.find((item) => item.parcelId === 'L-001')!.reportedValueYen).toBe(lockedValue);
    expect(state.reports[21]!.company.reportedNetWorthYen).toBe(computeReportedNetWorthYen(state));

    const again = run(state, { type: 'RevalueLand', parcelId: 'L-001' });
    expect(again.state.land['L-001']!.pendingRevaluationEffectiveTurnIndex).toBe(24);
  });

  it('cancels a pending revaluation when the parcel is sold before it takes effect', () => {
    let state = createGame(noIncomeScenario());
    state = run(state, { type: 'BuyLand', parcelId: 'L-007' }).state;
    state = advance(state, 2);
    state = run(state, { type: 'RevalueLand', parcelId: 'L-007' }).state;
    expect(state.land['L-007']!.pendingRevaluationValueYen).toBeGreaterThan(0);

    state = run(state, { type: 'SellLand', parcelId: 'L-007' }).state;
    expect(state.land['L-007']!.owned).toBe(false);
    expect(state.land['L-007']!.reportedValueYen).toBe(0);
    expect(state.land['L-007']!.pendingRevaluationValueYen).toBe(0);
    expect(state.land['L-007']!.pendingRevaluationEffectiveTurnIndex).toBe(-1);

    state = advance(state, 2);
    expect(state.land['L-007']!.reportedValueYen).toBe(0);
    expect(state.land['L-007']!.pendingRevaluationValueYen).toBe(0);
  });

  it('rejects revaluing unowned land and rejects structurally tampered company/land state', () => {
    const state = createGame(cloneLegacyScenario());
    const unowned = tryRun(state, { type: 'RevalueLand', parcelId: 'L-001' });
    expect(unowned.ok).toBe(false);
    if (!unowned.ok) expect(unowned.error.code).toBe('LAND_NOT_OWNED');

    const base = JSON.parse(serializeState(state)) as any;

    const oldSchema = structuredClone(base);
    oldSchema.schemaVersion = 2;
    expect(() => deserializeState(JSON.stringify(oldSchema))).toThrow();

    const badShares = structuredClone(base);
    badShares.company.playerShares = 100_001;
    expect(() => deserializeState(JSON.stringify(badShares))).toThrow();

    const badTradeTurn = structuredClone(base);
    badTradeTurn.company.lastOwnShareTradeTurnIndex = 1;
    expect(() => deserializeState(JSON.stringify(badTradeTurn))).toThrow();

    const badReported = structuredClone(base);
    badReported.land['L-001'].reportedValueYen = 1;
    expect(() => deserializeState(JSON.stringify(badReported))).toThrow();

    const badPending = structuredClone(base);
    badPending.land['L-001'].pendingRevaluationValueYen = 1;
    expect(() => deserializeState(JSON.stringify(badPending))).toThrow();
  });

  it('keeps a full month of public notice and rejects a second revaluation while notice is pending', () => {
    let state = createGame(noIncomeScenario());
    state = run(state, { type: 'BuyLand', parcelId: 'L-001' }).state;
    state = advance(state, 20);
    state = run(state, { type: 'RevalueLand', parcelId: 'L-001' }).state;
    state = run(state, { type: 'AdvanceMonth' }).state;
    const blocked = tryRun(state, { type: 'RevalueLand', parcelId: 'L-001' });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.error.code).toBe('REVALUATION_PENDING');
    expect(() => validateState(state)).not.toThrow();
  });
});
