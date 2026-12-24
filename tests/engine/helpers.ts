import { createGame, dispatch } from '../../src/engine/game';
import { defaultPhase1Config } from '../../src/engine/config';
import type { Command, CommandReceipt, GameState, Phase1Config } from '../../src/engine/types';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type CommandDraft = DistributiveOmit<Command, 'commandId'>;

let commandSequence = 0;

/** Build an editable deep copy of the default calibration for a test scenario. */
export function makeConfig(patch?: (config: any) => void): Phase1Config {
  const config = structuredClone(defaultPhase1Config) as any;
  if (patch) patch(config);
  return config as Phase1Config;
}

export function newGame(config: Phase1Config = defaultPhase1Config): GameState {
  return createGame(config);
}

export function tryRun(state: GameState, command: CommandDraft) {
  return dispatch(state, { ...command, commandId: `test-${++commandSequence}` } as Command);
}

export function run(state: GameState, command: CommandDraft): { state: GameState; receipt: CommandReceipt } {
  const result = tryRun(state, command);
  if (!result.ok) {
    throw new Error(`${command.type} failed: ${result.error.code} ${result.error.message}`);
  }
  return { state: result.state, receipt: result.receipt };
}

/** Spend most of a cash budget at the current ask, shrinking the order if fees need room. */
export function buyWithBudget(state: GameState, budget: number): GameState {
  if (budget <= 0) return state;
  let qty = Math.floor(budget / (state.market.priceYen * 1.03));
  while (qty > 0) {
    const result = tryRun(state, { type: 'BuyStock', qty });
    if (result.ok) return result.state;
    if (result.error.code !== 'INSUFFICIENT_CASH') {
      throw new Error(`${result.error.code} ${result.error.message}`);
    }
    qty = Math.floor(qty * 0.95);
  }
  return state;
}

export function flatReferenceConfig(referencePrices: number[], patch?: (config: any) => void): Phase1Config {
  return makeConfig((config) => {
    config.asset.referencePrices = referencePrices;
    if (patch) patch(config);
  });
}
