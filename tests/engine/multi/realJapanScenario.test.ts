import { describe, expect, it } from 'vitest';
import {
  REAL_JAPAN72_SCENARIO,
  createGame,
  deserializeState,
  dispatch,
  getView,
  serializeState,
} from '../../../src/engine/multi/index';
import { run } from './helpers';

describe('Real Japan 72-turn scenario — 24 curated equities, 7211 mid-game IPO, BOJ rate linkage', () => {
  it('validates 24 real equities, real BOJ-linked policy rates, and blocks pre-IPO trading of 7211', () => {
    expect(REAL_JAPAN72_SCENARIO.assets).toHaveLength(24);
    expect(REAL_JAPAN72_SCENARIO.landParcels).toHaveLength(96);
    expect(REAL_JAPAN72_SCENARIO.landParcels[0]!.initialValueYen).toBe(500_000_000); // 银座四丁目地王 5亿日元
    expect(REAL_JAPAN72_SCENARIO.landParcels[59]!.initialValueYen).toBe(2_000_000); // 大和站 200万日元
    expect(REAL_JAPAN72_SCENARIO.landParcels[74]!.initialValueYen).toBe(1_800_000); // 濑谷·三境 180万日元
    expect(REAL_JAPAN72_SCENARIO.policyByTurn[0]!.policyRateAnnualBp).toBe(650); // 1985-01 BOJ 5.0% + 1.5%
    expect(REAL_JAPAN72_SCENARIO.policyByTurn[25]!.policyRateAnnualBp).toBe(400); // 1987-02 BOJ 2.5% + 1.5%
    expect(REAL_JAPAN72_SCENARIO.policyByTurn[52]!.policyRateAnnualBp).toBe(475); // 1989-05 BOJ 3.25% + 1.5%
    expect(REAL_JAPAN72_SCENARIO.policyByTurn[67]!.policyRateAnnualBp).toBe(750); // 1990-08 BOJ 6.0% + 1.5%

    const state = createGame(REAL_JAPAN72_SCENARIO);
    const view0 = getView(state);
    const listedAtStart = view0.markets.filter((m) => m.listed);
    expect(listedAtStart).toHaveLength(23);
    const m7211 = view0.markets.find((m) => m.assetId === '7211')!;
    expect(m7211.listed).toBe(false);
    expect(m7211.ipoTurnIndex).toBe(47);

    // Pre-IPO buy is strictly rejected
    const res = dispatch(state, { commandId: 'pre-ipo-buy', type: 'BuyAsset', assetId: '7211', qty: 1 });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('ASSET_NOT_LISTED');
  });

  it('lists 7211 Mitsubishi Motors at turn 47 (1988-12) with IPO news, and links loan rates to BOJ trajectory', { timeout: 15_000 }, () => {
    let state = createGame(REAL_JAPAN72_SCENARIO);

    // Advance to turn 25 (1987-02: BOJ 2.5% -> policy benchmark 4.00%)
    for (let t = 0; t < 25; t += 1) {
      state = run(state, { type: 'AdvanceMonth' }).state;
    }
    expect(getView(state).monthLabel).toBe('1987-02');
    state = run(state, { type: 'BuyAsset', assetId: '8058', qty: 1000 }).state;
    state = run(state, { type: 'Borrow', productId: 'B-004', amountYen: 100_000 }).state;
    const earlyContracts = state.contracts.filter((c) => c.terms.openedTurnIndex === 25);
    expect(earlyContracts.length).toBeGreaterThan(0);
    // B-004 = policy 400bp + spread 50bp = 450bp
    for (const c of earlyContracts) {
      expect(c.terms.annualRateBp).toBe(450);
    }

    // Advance through turn 47 (1988-12): 7211 lists!
    for (let t = 25; t < 47; t += 1) {
      state = run(state, { type: 'AdvanceMonth' }).state;
    }
    const view47 = getView(state);
    expect(view47.monthLabel).toBe('1988-12');
    expect(view47.markets.filter((m) => m.listed)).toHaveLength(24);
    expect(view47.markets.find((m) => m.assetId === '7211')!.listed).toBe(true);
    expect(view47.news.some((n) => n.id === 'N-IPO-7211')).toBe(true);
    expect(state.journal.some((e) => e.type === 'AssetListed' && e.details.assetId === '7211')).toBe(true);

    // Now 7211 can be bought cleanly
    state = run(state, { type: 'BuyAsset', assetId: '7211', qty: 10 }).state;
    expect(state.positions['7211']!.qty).toBe(10);

    // Run to the end (turn 72) and verify save/load round-trip
    while (!state.ended) {
      state = run(state, { type: 'AdvanceMonth' }).state;
    }
    expect(state.endReason).toBe('HORIZON');
    expect(state.turnIndex).toBe(72);
    const saved = serializeState(state);
    expect(serializeState(deserializeState(saved))).toBe(saved);
  });
});
