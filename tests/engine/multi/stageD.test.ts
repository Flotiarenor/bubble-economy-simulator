import { describe, expect, it } from 'vitest';
import {
  LEGACY72_SCENARIO,
  createGame,
  deserializeState,
  dispatch,
  getView,
  serializeState,
} from '../../../src/engine/multi/index';
import { run } from './helpers';

describe('Stage D — Complete 72-turn Legacy72 scenario with stocks, land, credit and news', () => {
  it('unlocks legacy news events, tracks read state, and updates acquisition gauge', () => {
    let state = createGame(LEGACY72_SCENARIO);
    const view0 = getView(state);
    expect(view0.news.map((n) => n.id)).toEqual(['N-001']);
    expect(view0.unreadNewsCount).toBe(1);
    expect(view0.acquisitionGauge).toBe(6000);

    // Locked news cannot be marked read
    const locked = dispatch(state, { commandId: 'read-locked', type: 'MarkNewsRead', newsId: 'N-002' });
    expect(locked.ok).toBe(false);
    if (!locked.ok) expect(locked.error.code).toBe('NEWS_LOCKED');

    state = run(state, { type: 'MarkNewsRead', newsId: 'N-001' }).state;
    expect(getView(state).unreadNewsCount).toBe(0);

    // Advance to turn 6 where N-002 unlocks (gaugeDelta: -700)
    for (let t = 0; t < 6; t++) {
      state = run(state, { type: 'AdvanceMonth' }).state;
    }
    const view6 = getView(state);
    expect(view6.news.some((n) => n.id === 'N-002')).toBe(true);
    expect(view6.acquisitionGauge).toBe(5300);
  });

  it('plays a full 72-turn Legacy72 session combining stocks, land, B-002/B-004 loans, repayment and news', () => {
    let state = createGame(LEGACY72_SCENARIO);

    // Turn 0: buy stock S-001 and affordable land L-007 (3M yen)
    state = run(state, { type: 'BuyAsset', assetId: 'S-001', qty: 3 }).state;
    state = run(state, { type: 'BuyLand', parcelId: 'L-007' }).state;

    // Borrow modest amount from both stock & land pools
    state = run(state, { type: 'Borrow', productId: 'B-004', amountYen: 400_000 }).state;
    state = run(state, { type: 'Borrow', productId: 'B-002', amountYen: 500_000 }).state;

    // Run through all 72 turns
    for (let t = 0; t < LEGACY72_SCENARIO.turns; t++) {
      if (state.ended) break;
      state = run(state, { type: 'AdvanceMonth' }).state;
      expect(state.cashYen).toBeGreaterThanOrEqual(0);
    }

    expect(state.ended).toBe(true);
    expect(['HORIZON', 'DEFAULT', 'BANKRUPTCY']).toContain(state.endReason);
    if (state.endReason === 'HORIZON') {
      expect(state.turnIndex).toBe(72);
      expect(state.reports).toHaveLength(72);
      expect(getView(state).news).toHaveLength(15);
    }

    // Round-trip save/load stays strictly valid
    const serialized = serializeState(state);
    const restored = deserializeState(serialized);
    expect(serializeState(restored)).toBe(serialized);
  });
});
