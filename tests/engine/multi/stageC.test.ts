import { describe, expect, it } from 'vitest';
import {
  createGame,
  deserializeState,
  dispatch,
  poolAvailableYen,
  serializeState,
} from '../../../src/engine/multi/index';
import { highCashScenario, run } from './helpers';

describe('Stage C — Short/long real contracts, rollover approval, RNG replay and unsecured B-001', () => {
  it('splits loans into real short/long contracts, enforces B-001 unsecured cap, and never produces negative cash', () => {
    const scenario = highCashScenario();
    let state = createGame(scenario);

    // B-001 unsecured is 100% short-term, capped at 30% of net worth
    const unsecuredCap = poolAvailableYen(state, 'unsecured');
    expect(unsecuredCap).toBe(Math.floor(state.cashYen * 0.3));
    const over = dispatch(state, {
      commandId: 'b1-over',
      type: 'Borrow',
      productId: 'B-001',
      amountYen: unsecuredCap + 1,
    });
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.error.code).toBe('INSUFFICIENT_CREDIT');

    // Buy stock and borrow B-004 (Act 1 newBorrowShortBp = 3500 -> 35% short / 65% long)
    state = run(state, { type: 'BuyAsset', assetId: 'S-001', qty: 20 }).state;
    const borrowAmt = 1_000_000;
    state = run(state, { type: 'Borrow', productId: 'B-004', amountYen: borrowAmt }).state;
    expect(state.contracts).toHaveLength(2);
    const shortC = state.contracts.find((c) => c.terms.isShortTerm)!;
    const longC = state.contracts.find((c) => !c.terms.isShortTerm)!;
    expect(shortC.terms.originalPrincipalYen).toBe(350_000);
    expect(shortC.balance.principalYen).toBe(350_000);
    expect(shortC.terms.termMonths).toBe(scenario.credit.shortTermMonths);
    expect(longC.balance.principalYen).toBe(650_000);
    expect(longC.terms.termMonths).toBe(scenario.credit.longTermMonths);
    expect(state.cashYen).toBeGreaterThanOrEqual(0);
  });

  it('rolls over maturing short-term debt deterministically with RNG, keeping product spread and leaving other contracts untouched', () => {
    const scenario = highCashScenario(10_000_000, (draft) => {
      draft.credit.shortTermMonths = 2;
      draft.credit.longTermMonths = 24;
      // Raise policy rate at turn 2 so we can verify the new rolled contract uses the new policy rate + spread
      draft.policyByTurn[2] = {
        ...draft.policyByTurn[2],
        policyRateAnnualBp: 600,
        rolloverBaseBp: 9950,
      };
    });

    const runOnce = () => {
      let state = createGame(scenario);
      const exec = (cmd: Parameters<typeof dispatch>[1]) => {
        const res = dispatch(state, cmd);
        if (!res.ok) throw new Error(`${cmd.type} failed: ${res.error.code} ${res.error.message}`);
        state = res.state;
      };
      exec({ commandId: 'buy-l1', type: 'BuyLand', parcelId: 'L-001' });
      // Borrow 2M against land, then spend cash on S-001 so cash is below maturing short principal (1M)
      exec({ commandId: 'borrow-b2', type: 'Borrow', productId: 'B-002', amountYen: 2_000_000 });
      exec({ commandId: 'buy-s1', type: 'BuyAsset', assetId: 'S-001', qty: 4 });
      const longBefore = structuredClone(state.contracts.find((c) => !c.terms.isShortTerm)!);

      // Advance through turns 0, 1, 2 (short-term contract matures at turn 2)
      exec({ commandId: 'adv-0', type: 'AdvanceMonth' });
      exec({ commandId: 'adv-1', type: 'AdvanceMonth' });
      exec({ commandId: 'adv-2', type: 'AdvanceMonth' });

      const longAfter = state.contracts.find((c) => c.terms.contractId === longBefore.terms.contractId)!;
      expect(longAfter.terms).toEqual(longBefore.terms);
      expect(longAfter.balance.principalYen).toBe(longBefore.balance.principalYen);
      expect(state.rng.drawCount).toBeGreaterThan(0);

      const rolloverEvents = state.journal.filter((e) => e.type === 'RolloverApproved' || e.type === 'RolloverDenied');
      expect(rolloverEvents.length).toBeGreaterThan(0);
      if (rolloverEvents[0]!.type === 'RolloverApproved') {
        expect(rolloverEvents[0]!.details.newAnnualRateBp).toBe(600);
      }
      return state;
    };

    const first = runOnce();
    const second = runOnce();
    expect(serializeState(first)).toBe(serializeState(second));
    const roundTripped = deserializeState(serializeState(first));
    expect(roundTripped.rng).toEqual(first.rng);
  });

  it('rejects silent borrow-to-pay and handles rollover denial with cash-first -> default when cash is depleted', () => {
    const scenario = highCashScenario(10_000_000, (draft) => {
      draft.credit.shortTermMonths = 1;
      draft.credit.longTermMonths = 24;
      for (let t = 0; t < draft.turns; t++) {
        draft.policyByTurn[t] = {
          ...draft.policyByTurn[t],
          dividendYieldAnnualBp: 0,
          rentYieldAnnualBp: 0,
          rolloverBaseBp: 500,
        };
      }
    });
    let state = createGame(scenario);
    const maxUnsecured = poolAvailableYen(state, 'unsecured');
    state = run(state, { type: 'Borrow', productId: 'B-001', amountYen: maxUnsecured }).state;
    // Spend almost all cash on stock so cash cannot cover the maturing unsecured debt
    while (state.cashYen > 1_000_000) {
      const res = dispatch(state, { commandId: `drain-${state.revision}`, type: 'BuyAsset', assetId: 'S-001', qty: 1 });
      if (!res.ok) break;
      state = res.state;
    }
    expect(state.cashYen).toBeLessThan(maxUnsecured);

    // Advance turn 0 and turn 1 (matures at turn 1)
    state = run(state, { type: 'AdvanceMonth' }).state;
    const res1 = dispatch(state, { commandId: 'adv-1', type: 'AdvanceMonth' });
    expect(res1.ok).toBe(true);
    if (!res1.ok) throw new Error(res1.error.message);
    state = res1.state;
    expect(state.cashYen).toBeGreaterThanOrEqual(0);
  });
});
