/**
 * Phase 1 test driver. No browser UI and no historical-data claim: the default
 * reference prices are a fixed synthetic scenario, clearly labeled in config.
 *
 * Run: npm run demo:phase1
 *      npm run demo:phase1 -- crash
 *      npm run demo:phase1 -- baseline
 *      npm run demo:phase1 -- whale
 */
import { defaultPhase1Config } from '../engine/config';
import { createGame, dispatch, getView } from '../engine/game';
import type { Command, GameState } from '../engine/types';

let commandNumber = 0;

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type CommandDraft = DistributiveOmit<Command, 'commandId'>;

function run(state: GameState, command: CommandDraft): GameState {
  const result = dispatch(state, { ...command, commandId: `demo-${++commandNumber}` } as Command);
  if (!result.ok) throw new Error(`${command.type} failed: ${result.error.code} ${result.error.message}`);
  return result.state;
}

function tryRun(state: GameState, command: CommandDraft) {
  return dispatch(state, { ...command, commandId: `demo-${++commandNumber}` } as Command);
}

function buyBudget(state: GameState, budget: number): GameState {
  if (budget <= 0) return state;
  let qty = Math.floor(budget / (state.market.priceYen * 1.03));
  while (qty > 0) {
    const result = tryRun(state, { type: 'BuyStock', qty });
    if (result.ok) return result.state;
    if (result.error.code !== 'INSUFFICIENT_CASH') throw new Error(`${result.error.code} ${result.error.message}`);
    qty = Math.floor(qty * 0.95);
  }
  return state;
}

function line(state: GameState, label: string): void {
  const v = getView(state);
  console.log(
    `${label.padEnd(9)} ${v.monthLabel} price=${String(v.priceYen).padStart(4)} ` +
    `qty=${String(v.positionQty).padStart(5)} cash=${String(v.cashYen).padStart(8)} ` +
    `debt=${String(v.poolDebtYen).padStart(8)} capacity=${String(v.poolCapacityYen).padStart(8)} ` +
    `forced=${String(v.forcedSaleCount).padStart(3)} ${v.ended ? v.endReason : ''}`,
  );
}

function baseline(): void {
  console.log('BASELINE: no player orders. Frozen pool inventories and price must equal the reference.');
  const config = structuredClone(defaultPhase1Config) as any;
  let state = createGame(config);
  for (let i = 0; i < 12; i++) {
    const before = state.market.inventories;
    const next = run(state, { type: 'AdvanceMonth' });
    const report = next.monthReports[next.monthReports.length - 1]!;
    const unchanged = JSON.stringify(before) === JSON.stringify(next.market.inventories);
    console.log(
      `${report.monthLabel}: close=${report.closingPriceYen} reference=${report.referencePriceYen} ` +
      `inventoriesUnchanged=${unchanged} forced=${report.forcedSalesThisMonth}`,
    );
    state = next;
  }
}

function leverage(): void {
  console.log('LEVERAGE: fixed synthetic reference path, deliberate borrowing strategy.');
  const config = structuredClone(defaultPhase1Config) as any;
  let state = createGame(config);
  state = run(state, { type: 'BuyStock', qty: 1000 });
  for (let month = 0; month < 36; month++) {
    const view = getView(state);
    const borrowAmount = Math.floor(view.availableBorrowingYen * 0.7);
    if (borrowAmount >= 10_000) state = run(state, { type: 'Borrow', amountYen: borrowAmount });
    const cash = getView(state).cashYen;
    if (cash > 350_000) state = buyBudget(state, cash - 300_000);
    state = run(state, { type: 'AdvanceMonth' });
    const report = state.monthReports[state.monthReports.length - 1]!;
    const forcedEvents = report.events.filter((event) => event.type === 'ForcedSaleFilled');
    const firstForced = forcedEvents[0];
    line(state, `month ${String(month + 1).padStart(2)}`);
    if (firstForced) {
      console.log(
        `          forced ${forcedEvents.length} sale(s); first qty=${firstForced.details.qty} ` +
        `average=${firstForced.details.averagePriceYen} final=${firstForced.details.finalPriceYen} ` +
        `net=${firstForced.details.netCashYen}`,
      );
    }
    if (state.ended) break;
  }
  const last = state.monthReports[state.monthReports.length - 1];
  if (last) {
    const significant = last.events.filter((event) =>
      ['MarginCall', 'CashCureApplied', 'ForcedSaleFilled', 'Default'].includes(event.type));
    console.log(`Last close significant events: ${significant.map((event) => event.type).join(', ') || 'none'}`);
  }
}

function crash(): void {
  console.log('CRASH: four-month leverage then a steep reference fall; multiple forced-sale rounds.');
  const config = structuredClone(defaultPhase1Config) as any;
  config.initialCashYen = 1_200_000;
  config.asset.referencePrices = [800, 800, 640, 560, 500, 450, 400];
  let state = createGame(config);
  state = run(state, { type: 'BuyStock', qty: 1000 });
  for (let month = 0; month < 4; month++) {
    const view = getView(state);
    const borrowAmount = Math.floor(view.availableBorrowingYen * 0.98);
    if (borrowAmount >= 10_000) state = run(state, { type: 'Borrow', amountYen: borrowAmount });
    state = buyBudget(state, getView(state).cashYen - 1000);
    const before = getView(state);
    const closed = dispatch(state, { ...{ type: 'AdvanceMonth' } as const, commandId: `demo-${++commandNumber}` });
    if (!closed.ok) throw new Error(`${closed.error.code} ${closed.error.message}`);
    state = closed.state;
    const report = state.monthReports[state.monthReports.length - 1]!;
    line(state, `close ${String(month + 1).padStart(2)}`);
    console.log(
      `          before: price=${before.priceYen} qty=${before.positionQty} debt=${before.poolDebtYen}`,
    );
    for (const event of report.events) {
      if (event.type === 'MarginCall') {
        console.log(`          MARGIN_CALL overdue=${event.details.overdueYen} gap=${event.details.gapYen}`);
      }
      if (event.type === 'ForcedSaleFilled') {
        console.log(
          `          FORCED_SALE qty=${event.details.qty} avg=${event.details.averagePriceYen} ` +
          `final=${event.details.finalPriceYen} gross=${event.details.grossYen}`,
        );
      }
      if (event.type === 'CashCureApplied') {
        console.log(`          CASH_CURE amount=${event.details.amountYen}`);
      }
      if (event.type === 'Default') console.log(`          DEFAULT ${event.details.reason}`);
    }
    if (state.ended) break;
  }
  const final = getView(state);
  console.log(
    `FINAL price=${final.priceYen} qty=${final.positionQty} debt=${final.poolDebtYen} ` +
    `capacity=${final.poolCapacityYen} cash=${final.cashYen} netWorth=${final.netWorthYen} ` +
    `forcedCount=${final.forcedSaleCount} ended=${final.ended} ${final.endReason}`,
  );
}

function whale(): void {
  console.log('WHALE: a large order walks the frozen ladder; a round trip cannot create cash.');
  const config = structuredClone(defaultPhase1Config) as any;
  config.initialCashYen = 5_000_000_000;
  config.asset.referencePrices = new Array(6).fill(800);
  let state = createGame(config);
  for (let i = 0; i < 40; i++) {
    if (state.position.qty >= 400_000) break;
    state = run(state, { type: 'BuyStock', qty: 10_000 });
  }
  line(state, 'pumped');
  const v = getView(state);
  console.log(
    `          concentration=${v.concentrationBp}bp riskAverseSpread=${v.riskAverse.halfSpreadBp}bp ` +
    `effectiveBidDepth=${v.riskAverse.effectiveBidDepthShares}`,
  );
  const dumped = run(state, { type: 'SellStock', qty: state.position.qty });
  line(dumped, 'dumped');
  console.log(`          round-trip netWorth ${v.netWorthYen} -> ${getView(dumped).netWorthYen}`);
}

const mode = (process.argv[2] ?? 'leverage').toLowerCase();
const modes: Record<string, () => void> = { baseline, leverage, crash, whale };
const selected = modes[mode];
if (!selected) {
  console.error(`Unknown demo mode "${mode}". Use baseline, leverage, crash or whale.`);
  process.exitCode = 2;
} else {
  commandNumber = 0;
  selected();
}
