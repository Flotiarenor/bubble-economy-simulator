import { describe, expect, it } from 'vitest';
import {
  LEGACY72_SCENARIO,
  createGame,
  deserializeState,
  dispatch,
  getView,
  serializeState,
  validateScenario,
  validateState,
} from '../../../src/engine/multi/index';
import type { MultiCommand, MultiGameState } from '../../../src/engine/multi/index';
import { cloneLegacyScenario, highCashScenario, run } from './helpers';

function allOrders(state: MultiGameState): number {
  return Object.values(state.markets).reduce((sum, market) => sum + market.ladder.length, 0);
}

function baselineCommands(): MultiCommand[] {
  return Array.from({ length: LEGACY72_SCENARIO.turns }, (_, turn) => ({
    commandId: `baseline-${turn}`,
    type: 'AdvanceMonth' as const,
  }));
}

describe('Stage A — Scenario, 72 turns and multi-stock markets', () => {
  it('initializes 12 legacy stocks with independent pools, conservation and valid per-asset market profiles', () => {
    validateScenario(LEGACY72_SCENARIO);
    const state = createGame(LEGACY72_SCENARIO);
    const view = getView(state);
    const expectedNames = [
      '大和商社', '东海银行', '东洋地产', '三菱商事', '三井物产', '住友银行',
      '富士银行', '野村证券', '日兴证券', '东京海上火灾', '日本制铁', '松下电器',
    ];
    expect(LEGACY72_SCENARIO.turns).toBe(72);
    expect(LEGACY72_SCENARIO.acts).toHaveLength(3);
    expect(LEGACY72_SCENARIO.assets.map((asset) => asset.id)).toEqual(
      Array.from({ length: 12 }, (_, i) => `S-${String(i + 1).padStart(3, '0')}`),
    );
    expect(LEGACY72_SCENARIO.assets.map((asset) => asset.name)).toEqual(expectedNames);
    expect(LEGACY72_SCENARIO.assets.reduce((sum, asset) => sum + asset.indexWeightBp, 0)).toBe(10_000);
    expect(state.schemaVersion).toBe(2);
    expect(state.turnIndex).toBe(0);
    expect(view.markets).toHaveLength(12);
    expect(view.positions).toHaveLength(12);
    expect(state.cashYen).toBe(10_000_000);
    expect(view.netWorthYen).toBe(10_000_000);
    expect(view.stockIndexPoints).toBe(10_000);
    expect(view.referenceStockIndexPoints).toBe(10_000);
    expect(view.monthLabel).toBe('1985-01');
    expect(view.act?.id).toBe(1);
    expect(view.currentPolicy?.policyRateAnnualBp).toBe(360);

    for (const asset of LEGACY72_SCENARIO.assets) {
      const market = state.markets[asset.id]!;
      expect(market.priceYen).toBe(asset.initialReferencePriceYen);
      expect(market.priceYen % asset.tickSizeYen).toBe(0);
      expect(market.ladder.length).toBeGreaterThan(0);
      expect(market.ladder.every((order) => order.priceYen % asset.tickSizeYen === 0)).toBe(true);
      expect(state.positions[asset.id]).toEqual({ qty: 0, costYen: 0 });
      const external = Object.values(market.inventories).reduce((sum, qty) => sum + qty, 0);
      expect(external + state.positions[asset.id]!.qty).toBe(asset.market.totalFloatQty);
      expect(asset.referenceClosesYen).toHaveLength(72);
      expect(asset.referenceClosesYen.every((price) => price > 0 && price % asset.tickSizeYen === 0)).toBe(true);
    }
    validateState(state);
  });

  it('runs 72 no-player turns: reference prices reproduce exactly, acts advance, and turn 72 ends the game', () => {
    let state = createGame(LEGACY72_SCENARIO);
    const initialInventories = Object.fromEntries(
      LEGACY72_SCENARIO.assets.map((asset) => [asset.id, structuredClone(state.markets[asset.id]!.inventories)]),
    );
    const initialView = getView(state);
    expect(initialView.monthLabel).toBe('1985-01');
    expect(initialView.act?.id).toBe(1);
    const commands = baselineCommands();

    for (let turn = 0; turn < LEGACY72_SCENARIO.turns; turn++) {
      const result = dispatch(state, commands[turn]!);
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error(result.error.message);
      state = result.state;
      for (const asset of LEGACY72_SCENARIO.assets) {
        expect(state.markets[asset.id]!.priceYen).toBe(asset.referenceClosesYen[turn]);
      }
      const refreshed = result.receipt.events.filter((event) => event.type === 'MarketStepRefreshed');
      expect(refreshed).toHaveLength(12);
      for (const event of refreshed) expect(event.details.volumeQty).toBe(0);

      if (turn === 0) {
        const view = getView(state);
        expect(view.turnIndex).toBe(1);
        expect(view.monthLabel).toBe('1985-02');
        expect(view.act?.id).toBe(1);
      }
      if (turn === 23) {
        const view = getView(state);
        expect(view.turnIndex).toBe(24);
        expect(view.monthLabel).toBe('1987-01');
        expect(view.act?.id).toBe(2);
        expect(view.currentPolicy?.policyRateAnnualBp).toBe(480);
      }
      if (turn === 59) {
        const view = getView(state);
        expect(view.turnIndex).toBe(60);
        expect(view.monthLabel).toBe('1990-01');
        expect(view.act?.id).toBe(3);
        expect(view.currentPolicy?.policyRateAnnualBp).toBe(1020);
      }
    }

    expect(state.ended).toBe(true);
    expect(state.endReason).toBe('HORIZON');
    expect(state.turnIndex).toBe(72);
    expect(state.reports).toHaveLength(72);
    expect(state.reports[0]!.monthLabel).toBe('1985-01');
    expect(state.reports[71]!.monthLabel).toBe('1990-12');
    expect(state.reports[71]!.actId).toBe(3);
    const finalView = getView(state);
    expect(finalView.ended).toBe(true);
    expect(finalView.endReason).toBe('HORIZON');
    expect(finalView.monthLabel).toBe('1990-12');
    expect(finalView.act?.id).toBe(3);
    expect(finalView.currentPolicy).toBeNull();
    expect(finalView.stockIndexPoints).toBe(finalView.referenceStockIndexPoints);
    expect(state.reports[0]!.stockIndexPoints).toBe(state.reports[0]!.referenceStockIndexPoints);
    for (const asset of LEGACY72_SCENARIO.assets) {
      expect(state.markets[asset.id]!.inventories).toEqual(initialInventories[asset.id]);
    }
    const afterEnd = dispatch(state, { commandId: 'after-end', type: 'AdvanceMonth' });
    expect(afterEnd.ok).toBe(false);
    if (!afterEnd.ok) expect(afterEnd.error.code).toBe('GAME_OVER');
  });

  it('trades each stock in its own market without changing other assets, and derives portfolio/index values', () => {
    const scenario = highCashScenario(10_000_000_000);
    let state = createGame(scenario);
    const beforeS2 = structuredClone(state.markets['S-002']);
    const beforeS3 = structuredClone(state.markets['S-003']);
    const beforeS1 = structuredClone(state.markets['S-001']!);
    const bought = run(state, { type: 'BuyAsset', assetId: 'S-001', qty: 5000 });
    state = bought.state;
    expect(bought.receipt.summary.qtyFilled).toBe(5000);
    expect(state.positions['S-001']!.qty).toBe(5000);
    expect(state.positions['S-001']!.costYen).toBeGreaterThan(0);
    expect(scenario.initialCashYen - state.cashYen).toBe(state.positions['S-001']!.costYen);
    expect(state.positions['S-002']!.qty).toBe(0);
    expect(state.markets['S-002']).toEqual(beforeS2);
    expect(state.markets['S-003']).toEqual(beforeS3);
    expect(state.markets['S-001']!.priceYen).toBeGreaterThan(beforeS1.priceYen);
    expect(state.markets['S-001']!.ladder).not.toEqual(beforeS1.ladder);
    expect(state.markets['S-001']!.priceYen).toBeGreaterThan(scenario.assets.find((a) => a.id === 'S-001')!.initialReferencePriceYen);

    const view = getView(state);
    let manualIndex = 0;
    let manualNetWorth = state.cashYen;
    for (const asset of scenario.assets) {
      const market = state.markets[asset.id]!;
      manualIndex += Math.floor((asset.indexWeightBp * market.priceYen) / asset.initialReferencePriceYen);
      manualNetWorth += state.positions[asset.id]!.qty * market.priceYen;
    }
    expect(view.stockIndexPoints).toBe(manualIndex);
    expect(view.referenceStockIndexPoints).toBe(10_000);
    expect(view.stockIndexPoints).toBeGreaterThan(10_000);
    expect(view.netWorthYen).toBe(manualNetWorth);
    expect(view.positions.find((p) => p.assetId === 'S-001')).toMatchObject({
      qty: 5000,
      priceYen: state.markets['S-001']!.priceYen,
      marketValueYen: 5000 * state.markets['S-001']!.priceYen,
    });
    expect(view.markets.find((m) => m.assetId === 'S-001')!.premiumToReferenceBp).toBeGreaterThan(0);

    const beforeSecond = structuredClone(state.markets['S-001']);
    const second = run(state, { type: 'BuyAsset', assetId: 'S-002', qty: 100 });
    state = second.state;
    expect(second.receipt.summary.qtyFilled).toBe(100);
    expect(state.markets['S-001']).toEqual(beforeSecond);
    expect(state.markets['S-002']!.priceYen).toBeGreaterThan(scenario.assets.find((a) => a.id === 'S-002')!.initialReferencePriceYen);
    expect(getView(state).positions.find((p) => p.assetId === 'S-002')!.qty).toBe(100);
  });

  it('does not make splitting cheaper or reset impact, on both buys and sells', () => {
    const scenario = highCashScenario(10_000_000_000, (s) => {
      s.fees.buyCommissionBp = 20;
      s.fees.sellCommissionBp = 20;
    });
    const single = run(createGame(scenario), { type: 'BuyAsset', assetId: 'S-001', qty: 5000 });
    let split = createGame(scenario);
    for (let i = 0; i < 50; i++) split = run(split, { type: 'BuyAsset', assetId: 'S-001', qty: 100 }).state;
    const singleBuyView = getView(single.state);
    const splitBuyView = getView(split);
    expect(singleBuyView.positions.find((p) => p.assetId === 'S-001')!.qty).toBe(5000);
    expect(splitBuyView.positions.find((p) => p.assetId === 'S-001')!.qty).toBe(5000);
    expect(singleBuyView.markets.find((m) => m.assetId === 'S-001')!.priceYen).toBe(
      splitBuyView.markets.find((m) => m.assetId === 'S-001')!.priceYen,
    );
    expect(split.cashYen).toBeLessThanOrEqual(single.state.cashYen);
    const singleBuyCost = scenario.initialCashYen - single.state.cashYen;
    const splitBuyCost = scenario.initialCashYen - split.cashYen;
    expect(splitBuyCost).toBeGreaterThanOrEqual(singleBuyCost);

    const singleSell = run(single.state, { type: 'SellAsset', assetId: 'S-001', qty: 5000 });
    let splitSellState = single.state;
    for (let i = 0; i < 50; i++) {
      splitSellState = run(splitSellState, { type: 'SellAsset', assetId: 'S-001', qty: 100 }).state;
    }
    expect(getView(singleSell.state).positions.find((p) => p.assetId === 'S-001')!.qty).toBe(0);
    expect(getView(splitSellState).positions.find((p) => p.assetId === 'S-001')!.qty).toBe(0);
    expect(singleSell.state.markets['S-001']!.priceYen).toBe(splitSellState.markets['S-001']!.priceYen);
    expect(splitSellState.cashYen).toBeLessThanOrEqual(singleSell.state.cashYen);
    expect(getView(splitSellState).netWorthYen).toBeLessThanOrEqual(getView(singleSell.state).netWorthYen);
    expect(getView(singleSell.state).markets.find((m) => m.assetId === 'S-001')!.priceYen).toBeLessThan(
      singleBuyView.markets.find((m) => m.assetId === 'S-001')!.priceYen,
    );
  });

  it('keeps failed trades atomic and makes successful commands idempotent and revision-checked', () => {
    const state = createGame(LEGACY72_SCENARIO);
    const snapshot = structuredClone(state);
    const invalidCommands: MultiCommand[] = [
      { commandId: 'bad-asset', type: 'BuyAsset', assetId: 'S-999', qty: 1 },
      { commandId: 'bad-qty', type: 'BuyAsset', assetId: 'S-001', qty: 1.5 },
      { commandId: 'bad-sell', type: 'SellAsset', assetId: 'S-001', qty: 1 },
      { commandId: 'too-expensive', type: 'BuyAsset', assetId: 'S-001', qty: 1000 },
    ];
    for (const command of invalidCommands) {
      const result = dispatch(state, command);
      expect(result.ok).toBe(false);
      expect(state).toEqual(snapshot);
    }

    const buy: MultiCommand = { commandId: 'buy-once', type: 'BuyAsset', assetId: 'S-001', qty: 10 };
    const first = dispatch(state, buy, 0);
    expect(first.ok).toBe(true);
    if (!first.ok) throw new Error(first.error.message);
    const firstState = first.state;
    expect(firstState.revision).toBe(1);
    expect(firstState.positions['S-001']!.qty).toBe(10);
    const cashAfterFirst = firstState.cashYen;

    const duplicate = dispatch(firstState, buy, 0);
    expect(duplicate.ok).toBe(true);
    if (!duplicate.ok) throw new Error(duplicate.error.message);
    expect(duplicate.state.revision).toBe(1);
    expect(duplicate.state.cashYen).toBe(cashAfterFirst);
    expect(duplicate.state.positions['S-001']!.qty).toBe(10);
    expect(duplicate.receipt).toEqual(first.receipt);

    const conflict = dispatch(firstState, { commandId: 'buy-once', type: 'BuyAsset', assetId: 'S-001', qty: 11 });
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) expect(conflict.error.code).toBe('COMMAND_ID_CONFLICT');

    const stale = dispatch(firstState, { commandId: 'new-command', type: 'BuyAsset', assetId: 'S-001', qty: 1 }, 0);
    expect(stale.ok).toBe(false);
    if (!stale.ok) expect(stale.error.code).toBe('STALE_REVISION');
    expect(stale.state).toBe(firstState);
  });

  it('round-trips, restores, replays and rejects structural save tampering', () => {
    const scenario = cloneLegacyScenario();
    const commands: MultiCommand[] = [
      { commandId: 's-buy-s1', type: 'BuyAsset', assetId: 'S-001', qty: 10 },
      { commandId: 's-close-1', type: 'AdvanceMonth' },
      { commandId: 's-buy-s2', type: 'BuyAsset', assetId: 'S-002', qty: 2 },
      { commandId: 's-close-2', type: 'AdvanceMonth' },
      { commandId: 's-sell-s1', type: 'SellAsset', assetId: 'S-001', qty: 5 },
    ];
    const play = (list: MultiCommand[]): MultiGameState => {
      let state = createGame(scenario);
      for (const command of list) {
        const result = dispatch(state, command);
        if (!result.ok) throw new Error(`${command.commandId}: ${result.error.code} ${result.error.message}`);
        state = result.state;
      }
      return state;
    };
    let prefix = createGame(scenario);
    for (const command of commands.slice(0, 3)) {
      const result = dispatch(prefix, command);
      if (!result.ok) throw new Error(result.error.message);
      prefix = result.state;
    }
    const saved = serializeState(prefix);
    const restored = deserializeState(saved);
    expect(restored).toEqual(prefix);
    expect(restored.schemaVersion).toBe(2);
    let originalContinued = prefix;
    let restoredContinued = restored;
    for (const command of commands.slice(3)) {
      const a = dispatch(originalContinued, command);
      const b = dispatch(restoredContinued, command);
      if (!a.ok) throw new Error(a.error.message);
      if (!b.ok) throw new Error(b.error.message);
      originalContinued = a.state;
      restoredContinued = b.state;
    }
    expect(serializeState(restoredContinued)).toBe(serializeState(originalContinued));
    const replayed = play(commands);
    expect(serializeState(replayed)).toBe(serializeState(originalContinued));
    expect(serializeState(play(commands))).toBe(serializeState(replayed));

    const base = JSON.parse(saved) as any;
    expect(base.receipts && typeof base.receipts === 'object').toBe(true);
    const expectInvalid = (mutate: (copy: any) => void): void => {
      const copy = structuredClone(base);
      mutate(copy);
      expect(() => deserializeState(JSON.stringify(copy))).toThrow();
    };
    expectInvalid((copy) => { delete copy.positions['S-001']; });
    expectInvalid((copy) => { copy.positions['S-001'].qty = -1; });
    expectInvalid((copy) => { copy.markets['S-001'].priceYen += 1; });
    expectInvalid((copy) => { copy.markets['S-001'].ladder[0].priceYen += 1; });
    expectInvalid((copy) => { copy.markets['S-001'].inventories.core += 1; });
    expectInvalid((copy) => { copy.receipts = []; });
    expectInvalid((copy) => { delete copy.receipts[Object.keys(copy.receipts)[0]!]; });
    expectInvalid((copy) => { copy.reports[0].cashYen = 'bad'; });
    expectInvalid((copy) => { copy.rng.state = -1; });
    expectInvalid((copy) => { copy.scenario.assets[0].referenceClosesYen[0] += 1; });
  });

  it('keeps the 12-asset state and ladder within the measured Stage A size and time budget', () => {
    let state = createGame(LEGACY72_SCENARIO);
    const initialOrders = allOrders(state);
    const initialBytes = serializeState(state).length;
    const initialMaxPerAsset = Math.max(...Object.values(state.markets).map((market) => market.ladder.length));
    const start = performance.now();
    for (let i = 0; i < 5; i++) {
      const result = dispatch(state, { commandId: `perf-${i}`, type: 'AdvanceMonth' });
      if (!result.ok) throw new Error(result.error.message);
      state = result.state;
    }
    const averageAdvanceMs = (performance.now() - start) / 5;
    console.info(
      `[stage-a perf] assets=12 initialOrders=${initialOrders} initialMaxPerAsset=${initialMaxPerAsset} ` +
      `initialSerializedBytes=${initialBytes} avgAdvanceMs=${averageAdvanceMs.toFixed(2)}`,
    );
    expect(initialOrders).toBeLessThan(6000);
    expect(initialMaxPerAsset).toBeLessThan(1000);
    expect(initialBytes).toBeLessThan(1_000_000);
    expect(averageAdvanceMs).toBeLessThan(500);
    expect(state.reports).toHaveLength(5);
  });
});
