import { createGame, dispatch, LEGACY72_SCENARIO } from '../../../src/engine/multi/index';
import type { MultiCommand, MultiDispatchResult, MultiGameState, MultiStockScenario } from '../../../src/engine/multi/index';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type MultiCommandDraft = DistributiveOmit<MultiCommand, 'commandId'>;

let commandSequence = 0;

export function cloneLegacyScenario(patch?: (scenario: any) => void): MultiStockScenario {
  const scenario = structuredClone(LEGACY72_SCENARIO) as any;
  if (patch) patch(scenario);
  return scenario as MultiStockScenario;
}

export function highCashScenario(cashYen = 10_000_000_000, patch?: (scenario: any) => void): MultiStockScenario {
  return cloneLegacyScenario((scenario) => {
    scenario.initialCashYen = cashYen;
    if (patch) patch(scenario);
  });
}

export function newGame(scenario: MultiStockScenario = LEGACY72_SCENARIO): MultiGameState {
  return createGame(scenario);
}

export function tryRun(state: MultiGameState, command: MultiCommandDraft, expectedRevision?: number): MultiDispatchResult {
  return dispatch(
    state,
    { ...command, commandId: `multi-test-${++commandSequence}` } as MultiCommand,
    expectedRevision,
  );
}

export function run(state: MultiGameState, command: MultiCommandDraft): { state: MultiGameState; receipt: Extract<MultiDispatchResult, { ok: true }>['receipt'] } {
  const result = tryRun(state, command);
  if (!result.ok) throw new Error(`${command.type} failed: ${result.error.code} ${result.error.message}`);
  return { state: result.state, receipt: result.receipt };
}
