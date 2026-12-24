import { describe, expect, it } from 'vitest';
import { createGame, dispatch, validateState } from '../../src/engine/game';
import type { Command, GameState, LoanTerms } from '../../src/engine/types';
import { flatReferenceConfig, makeConfig } from './helpers';

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function termsEqual(a: LoanTerms, b: LoanTerms): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

describe('deterministic property-style invariant walk', () => {
  it('keeps cash, conservation, pool solvency and frozen terms through mixed valid and invalid commands', () => {
    const referencePrices = [800, 800, 860, 720, 520, 430, 500, 570, 620];
    for (const seed of [1, 7, 42, 2025]) {
      const random = mulberry32(seed);
      const config = makeConfig((c) => {
        c.initialCashYen = 2_000_000;
        c.asset.referencePrices = referencePrices;
      });
      let state: GameState = createGame(config);
      const frozenTerms = new Map<string, LoanTerms>();
      let commandNo = 0;
      for (let step = 0; step < 80; step++) {
        if (state.ended) break;
        const roll = random();
        const commandId = `prop-${seed}-${++commandNo}`;
        let command: Command;
        if (roll < 0.25) {
          const quantities = [10, 100, 500, 2500, 10000];
          command = { commandId, type: 'BuyStock', qty: quantities[Math.floor(random() * quantities.length)]! };
        } else if (roll < 0.42) {
          const owned = state.position.qty;
          const qty = owned > 0 ? Math.max(1, Math.floor(owned * (0.1 + random() * 0.6))) : 1;
          command = { commandId, type: 'SellStock', qty };
        } else if (roll < 0.62) {
          const debtCapacity = Math.max(0, Math.floor((state.position.qty * state.market.priceYen * 0.48) - 0));
          const amount = Math.max(100, Math.floor(debtCapacity * (0.1 + random() * 0.5)));
          command = { commandId, type: 'Borrow', amountYen: amount };
        } else if (roll < 0.76) {
          const active = state.contracts.filter((c) => c.balance.status === 'active' && c.balance.principalYen > 0);
          if (active.length > 0) {
            const contract = active[Math.floor(random() * active.length)]!;
            const amount = Math.max(1, Math.floor(contract.balance.principalYen * (0.05 + random() * 0.35)));
            command = { commandId, type: 'Repay', contractId: contract.terms.contractId, amountYen: amount };
          } else {
            command = { commandId, type: 'AdvanceMonth' };
          }
        } else {
          command = { commandId, type: 'AdvanceMonth' };
        }

        const before = state;
        const result = dispatch(before, command);
        if (!result.ok) {
          // Failed commands must be atomic.
          expect(state).toBe(before);
          expect(state.revision).toBe(before.revision);
          continue;
        }
        state = result.state;
        validateState(state);
        expect(state.cashYen).toBeGreaterThanOrEqual(0);
        expect(state.revision).toBe(before.revision + 1);
        for (const contract of state.contracts) {
          const id = contract.terms.contractId;
          const known = frozenTerms.get(id);
          if (known) expect(termsEqual(contract.terms, known)).toBe(true);
          else frozenTerms.set(id, structuredClone(contract.terms));
        }
        const viewCash = state.cashYen;
        expect(Number.isSafeInteger(viewCash)).toBe(true);
        expect(Number.isSafeInteger(state.position.costYen)).toBe(true);
        expect(Number.isSafeInteger(state.market.priceYen)).toBe(true);
        if (!state.ended) {
          // validateState already enforces debt <= capacity; check it explicitly too.
          const debt = state.contracts
            .filter((c) => c.balance.status !== 'closed')
            .reduce((sum, c) => sum + c.balance.principalYen + c.balance.unpaidInterestYen, 0);
          const capacity = Math.floor(Math.floor(state.position.qty * state.market.priceYen * config.loan.discountBp / 10_000) * config.loan.ltvBp / 10_000);
          if (debt > capacity) throw new Error(`seed ${seed}: debt ${debt} > capacity ${capacity}`);
        }
      }
    }
  });

  it('keeps a no-player multi-month run solvent with zero forced sales for varied references', () => {
    const config = flatReferenceConfig([800, 900, 400, 1000, 300, 700, 520, 880, 650, 450]);
    let state = createGame(config);
    while (!state.ended) {
      const result = dispatch(state, { commandId: `baseline-${state.monthIndex}`, type: 'AdvanceMonth' });
      expect(result.ok).toBe(true);
      if (!result.ok) break;
      state = result.state;
      validateState(state);
      expect(state.position.qty).toBe(0);
      expect(state.contracts).toHaveLength(0);
      expect(state.forcedSaleCount).toBe(0);
      expect(state.market.priceYen).toBe(config.asset.referencePrices[Math.min(state.monthIndex, config.asset.referencePrices.length - 1)]);
    }
  });
});
