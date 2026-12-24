import { describe, expect, it } from 'vitest';
import { createGame, dispatch } from '../../src/engine/game';
import { computePoolDemandsAtPrice, getView } from '../../src/engine/index';
import { buyWithBudget, flatReferenceConfig, makeConfig, newGame, run, tryRun } from './helpers';

const POOL_IDS = ['core', 'trend', 'value', 'riskAverse', 'backstop'] as const;

describe('five-pool call auction', () => {
  it('reproduces the fixed reference path with zero satellite flow and unchanged inventories when the player never trades', () => {
    const config = makeConfig();
    const refs = config.asset.referencePrices;
    let state = createGame(config);
    expect(state.market.priceYen).toBe(refs[0]);

    const initialDemands = computePoolDemandsAtPrice(state, refs[0]!, refs[0]!);
    for (const id of POOL_IDS) expect(initialDemands[id]).toBe(0);
    expect(initialDemands.total).toBe(0);

    for (let month = 0; month < refs.length; month++) {
      const inventoriesBefore = structuredClone(state.market.inventories);
      const result = dispatch(state, { commandId: `baseline-${month}`, type: 'AdvanceMonth' });
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error(result.error.message);
      state = result.state;
      const expected = refs[Math.min(month + 1, refs.length - 1)]!;
      expect(state.market.priceYen).toBe(expected);
      expect(state.market.inventories).toEqual(inventoriesBefore);

      const cleared = result.receipt.events.find((event) => event.type === 'MarketStepRefreshed');
      expect(cleared?.details.volumeQty).toBe(0);
      for (const id of POOL_IDS) {
        expect(cleared?.details[`${id}FillQty`]).toBe(0);
      }
      expect(state.position.qty).toBe(0);
      expect(state.contracts).toHaveLength(0);
    }
    expect(state.ended).toBe(true);
    expect(state.endReason).toBe('HORIZON');
  });

  it('makes a small buy impact small and a whale buy impact large', () => {
    const config = makeConfig((c) => {
      c.initialCashYen = 5_000_000_000;
      c.asset.referencePrices = new Array(6).fill(800);
    });
    const start = newGame(config);
    const small = run(start, { type: 'BuyStock', qty: 500 });
    const whale = run(start, { type: 'BuyStock', qty: 200_000 });
    const smallView = getView(small.state);
    const whaleView = getView(whale.state);

    expect(small.receipt.summary.qtyFilled).toBe(500);
    expect(whale.receipt.summary.qtyFilled).toBe(200_000);
    expect(smallView.priceYen).toBeLessThanOrEqual(803); // < 0.4% against an 800 yen reference
    expect(whaleView.priceYen).toBeGreaterThanOrEqual(950); // > 18% for a 20%-of-float order
    expect(whaleView.priceYen).toBeGreaterThan(smallView.priceYen);
    expect(whaleView.marketValueYen).toBeGreaterThan(smallView.marketValueYen);
    // Backstop stays out of the normal range; it has not sold a share here.
    expect(whale.state.market.inventories.backstop).toBe(0);
    expect(small.state.market.inventories.backstop).toBe(0);
  });

  it('charges the same gross cost and final price when one large order is split, never cheaper', () => {
    const config = makeConfig((c) => {
      c.initialCashYen = 5_000_000_000;
      c.asset.referencePrices = new Array(6).fill(800);
    });
    const start = newGame(config);
    const single = run(start, { type: 'BuyStock', qty: 200_000 });
    const singlePrice = getView(single.state).priceYen;

    let split = start;
    for (let i = 0; i < 40; i++) {
      split = run(split, { type: 'BuyStock', qty: 5000 }).state;
    }
    const splitView = getView(split);
    const singleView = getView(single.state);

    expect(singleView.positionQty).toBe(200_000);
    expect(splitView.positionQty).toBe(200_000);
    // Same frozen ladder, same tiers consumed: identical final mark and gross
    // consideration. Per-command commission rounding can only make splitting
    // more expensive, never cheaper.
    expect(splitView.priceYen).toBe(singlePrice);
    expect(splitView.cashYen).toBeLessThanOrEqual(singleView.cashYen);
    const singleCost = config.initialCashYen - singleView.cashYen;
    const splitCost = config.initialCashYen - splitView.cashYen;
    expect(splitCost).toBeGreaterThanOrEqual(singleCost);
    expect(splitCost - singleCost).toBeLessThanOrEqual(40); // only commission ceil differences
    expect(splitView.poolDebtYen).toBe(0);
  });

  it('lets trend and value act only at the month boundary, so split timing cannot trigger them early', () => {
    const config = makeConfig((c) => {
      c.initialCashYen = 5_000_000_000;
      c.asset.referencePrices = new Array(6).fill(800);
    });
    let state = newGame(config);
    for (let i = 0; i < 40; i++) {
      state = run(state, { type: 'BuyStock', qty: 10_000 }).state;
      // No autonomous strategy has traded inside the same market step.
      expect(state.market.inventories.trend).toBe(0);
      expect(state.market.inventories.value).toBe(0);
    }
    expect(state.market.priceYen).toBeGreaterThan(1100);
    const closed = run(state, { type: 'AdvanceMonth' });
    const refreshed = closed.receipt.events.find((event) => event.type === 'MarketStepRefreshed');
    expect(Number(refreshed?.details.trendFillQty)).toBeGreaterThan(0);
    expect(Number(refreshed?.details.valueFillQty)).toBeLessThan(0);
    expect(closed.state.market.inventories.trend).toBeGreaterThan(0);
    expect(closed.state.market.inventories.value).toBeLessThan(0);
    // Player price impact survived the boundary; the close did not reset to reference.
    expect(getView(closed.state).priceYen).toBeGreaterThan(1100);
  });

  it('also never makes split sells cheaper: same final price and no higher proceeds', () => {
    const config = makeConfig((c) => {
      c.initialCashYen = 5_000_000_000;
      c.asset.referencePrices = new Array(6).fill(800);
    });
    let pumped = newGame(config);
    for (let i = 0; i < 40; i++) pumped = run(pumped, { type: 'BuyStock', qty: 10_000 }).state;
    expect(pumped.position.qty).toBe(400_000);

    const single = run(pumped, { type: 'SellStock', qty: 400_000 });
    let split = pumped;
    for (let i = 0; i < 40; i++) split = run(split, { type: 'SellStock', qty: 10_000 }).state;
    const singleView = getView(single.state);
    const splitView = getView(split);
    expect(singleView.positionQty).toBe(0);
    expect(splitView.positionQty).toBe(0);
    expect(singleView.priceYen).toBe(splitView.priceYen);
    expect(splitView.cashYen).toBeLessThanOrEqual(singleView.cashYen);
    expect(splitView.netWorthYen).toBeLessThanOrEqual(singleView.netWorthYen);
    expect(singleView.priceYen).toBeLessThan(pumped.market.priceYen);
  });

  it('widens risk-averse spreads and thins bids when the player owns a concentrated position, and a large exit falls', () => {
    const config = makeConfig((c) => {
      c.initialCashYen = 5_000_000_000;
      c.asset.referencePrices = new Array(6).fill(800);
    });
    const initial = newGame(config);
    const initialView = getView(initial);
    let pumped = initial;
    for (let i = 0; i < 40; i++) {
      pumped = run(pumped, { type: 'BuyStock', qty: 10_000 }).state;
    }
    const pumpedView = getView(pumped);
    expect(pumpedView.positionQty).toBe(400_000);
    expect(pumpedView.concentrationBp).toBe(4000);
    expect(pumpedView.riskAverse.halfSpreadBp).toBeGreaterThan(initialView.riskAverse.halfSpreadBp);
    expect(pumpedView.riskAverse.effectiveBidDepthShares).toBeLessThan(initialView.riskAverse.effectiveBidDepthShares);
    expect(pumpedView.riskAverse.bidDepthFactorBp).toBeLessThan(10_000);
    expect(pumpedView.priceYen).toBeGreaterThan(1100);

    const dumped = run(pumped, { type: 'SellStock', qty: 400_000 });
    const dumpedView = getView(dumped.state);
    expect(dumped.receipt.summary.qtyFilled).toBe(400_000);
    expect(dumpedView.priceYen).toBeLessThan(pumpedView.priceYen * 0.8);
    expect(dumpedView.netWorthYen).toBeLessThan(pumpedView.netWorthYen);
    expect(dumpedView.positionQty).toBe(0);
  });

  it('caps extreme buying at the hard backstop ceiling and offers no riskless round trip at that price', () => {
    const config = makeConfig((c) => {
      c.initialCashYen = 50_000_000_000;
      c.asset.referencePrices = new Array(6).fill(800);
    });
    const initial = newGame(config);
    const initialView = getView(initial);
    const bought = run(initial, { type: 'BuyStock', qty: 1_500_000 });
    const boughtView = getView(bought.state);
    expect(bought.receipt.summary.qtyFilled).toBe(1_500_000);
    expect(boughtView.priceYen).toBe(boughtView.capPriceYen);
    expect(boughtView.priceYen).toBe(1600);
    expect(bought.state.market.inventories.backstop).toBeLessThan(0);
    expect(boughtView.priceYen).toBeLessThanOrEqual(boughtView.capPriceYen);

    const sold = run(bought.state, { type: 'SellStock', qty: 1_500_000 });
    const soldView = getView(sold.state);
    expect(soldView.priceYen).toBeLessThan(boughtView.priceYen);
    expect(soldView.priceYen).toBeLessThan(boughtView.capPriceYen);
    expect(soldView.netWorthYen).toBeLessThan(initialView.netWorthYen);
    expect(soldView.cashYen).toBeLessThan(initialView.cashYen);
    expect(soldView.positionQty).toBeGreaterThan(0); // no backstop bid at the high price
    expect(soldView.positionQty).toBeLessThan(1_500_000); // and the exit is rationed at the floor
  });

  it('stops a runaway very large borrow-buy loop once price is capped; feedback is finite', () => {
    const config = flatReferenceConfig(new Array(12).fill(800), (c) => {
      c.initialCashYen = 1_200_000;
    });
    let state = newGame(config);
    state = run(state, { type: 'BuyStock', qty: 1000 }).state;
    let rounds = 0;
    let lastPrice = state.market.priceYen;
    for (; rounds < 40; rounds++) {
      const view = getView(state);
      const amount = Math.floor(view.availableBorrowingYen * 0.98);
      if (amount < 1000) break;
      state = run(state, { type: 'Borrow', amountYen: amount }).state;
      const cashView = getView(state);
      const next = buyWithBudget(state, cashView.cashYen - 1000);
      if (next === state) break;
      state = next;
      lastPrice = state.market.priceYen;
      expect(state.market.priceYen).toBeLessThanOrEqual(getView(state).capPriceYen);
      expect(state.position.qty).toBeLessThanOrEqual(config.asset.totalFloatQty * 4);
    }
    const view = getView(state);
    expect(rounds).toBeGreaterThan(3);
    expect(rounds).toBeLessThan(40);
    expect(lastPrice).toBeGreaterThan(801);
    expect(view.poolDebtYen).toBeLessThanOrEqual(view.poolCapacityYen);
    for (const id of POOL_IDS) expect(Number.isSafeInteger(state.market.inventories[id])).toBe(true);
  });

  it('rejects invalid quantities atomically and never mutates the input state', () => {
    const state = newGame(makeConfig((c) => {
      c.asset.referencePrices = new Array(4).fill(800);
    }));
    const snapshot = structuredClone(state);
    const badQuantity = dispatch(state, { commandId: 'bad-qty', type: 'BuyStock', qty: 1.5 });
    expect(badQuantity.ok).toBe(false);
    expect(state).toEqual(snapshot);
    const tooMany = tryRun(state, { type: 'BuyStock', qty: 500_000_000 });
    expect(tooMany.ok).toBe(false);
    expect(state).toEqual(snapshot);
  });
});
