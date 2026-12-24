import { describe, expect, it } from 'vitest';
import { createGame, deserializeState, dispatch, getView, serializeState } from '../../src/engine/game';
import { RuleError } from '../../src/engine/errors';
import * as publicApi from '../../src/engine/index';
import type { Command, GameState } from '../../src/engine/types';
import { flatReferenceConfig, newGame, run } from './helpers';

describe('atomic commands, idempotency and replay', () => {
  it('returns failed commands without mutating the input state', () => {
    let state = newGame(flatReferenceConfig(new Array(4).fill(800), (c) => { c.initialCashYen = 3_000_000; }));
    state = run(state, { type: 'BuyStock', qty: 1000 }).state;
    const snapshot = structuredClone(state);

    const tooExpensive = dispatch(state, { commandId: 'too-expensive', type: 'BuyStock', qty: 100_000 });
    expect(tooExpensive.ok).toBe(false);
    if (!tooExpensive.ok) expect(['INSUFFICIENT_CASH', 'MONEY_LIMIT', 'ORDER_LIMIT']).toContain(tooExpensive.error.code);
    expect(state).toEqual(snapshot);

    const overBorrow = dispatch(state, { commandId: 'over-borrow', type: 'Borrow', amountYen: 10_000_000 });
    expect(overBorrow.ok).toBe(false);
    expect(state).toEqual(snapshot);

    const overSell = dispatch(state, { commandId: 'over-sell', type: 'SellStock', qty: 1001 });
    expect(overSell.ok).toBe(false);
    if (!overSell.ok) expect(overSell.error.code).toBe('INSUFFICIENT_POSITION');
    expect(state).toEqual(snapshot);

    const fractional = dispatch(state, { commandId: 'fractional', type: 'Borrow', amountYen: 10.5 });
    expect(fractional.ok).toBe(false);
    expect(state).toEqual(snapshot);
  });

  it('makes a successful command idempotent and rejects reusing its id for different content', () => {
    const start = newGame(flatReferenceConfig(new Array(4).fill(800), (c) => { c.initialCashYen = 3_000_000; }));
    const command: Command = { commandId: 'buy-once', type: 'BuyStock', qty: 1000 };
    const first = dispatch(start, command, 0);
    expect(first.ok).toBe(true);
    if (!first.ok) throw new Error(first.error.message);
    const stateAfterFirst = first.state;
    const revisionAfterFirst = stateAfterFirst.revision;

    const duplicate = dispatch(stateAfterFirst, command, 0); // even the old expected revision is accepted for a retry
    expect(duplicate.ok).toBe(true);
    if (!duplicate.ok) throw new Error(duplicate.error.message);
    expect(duplicate.state.revision).toBe(revisionAfterFirst);
    expect(duplicate.state.cashYen).toBe(stateAfterFirst.cashYen);
    expect(duplicate.state.position.qty).toBe(stateAfterFirst.position.qty);
    expect(duplicate.receipt).toEqual(first.receipt);

    const conflict = dispatch(stateAfterFirst, { commandId: 'buy-once', type: 'BuyStock', qty: 999 });
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) expect(conflict.error.code).toBe('COMMAND_ID_CONFLICT');
    expect(conflict.state).toBe(stateAfterFirst);
  });

  it('rejects stale revisions for a new command without changing state', () => {
    const start = newGame(flatReferenceConfig(new Array(4).fill(800)));
    const first = dispatch(start, { commandId: 'rev-0', type: 'BuyStock', qty: 100 }, 0);
    expect(first.ok).toBe(true);
    if (!first.ok) throw new Error(first.error.message);
    const snapshot = structuredClone(first.state);
    const stale = dispatch(first.state, { commandId: 'rev-old', type: 'BuyStock', qty: 100 }, 0);
    expect(stale.ok).toBe(false);
    if (!stale.ok) expect(stale.error.code).toBe('STALE_REVISION');
    expect(first.state).toEqual(snapshot);
  });

  it('serializes, restores and resumes at the exact same point, and replays deterministically', () => {
    const config = flatReferenceConfig([800, 800, 800, 800, 800], (c) => { c.initialCashYen = 3_000_000; });
    const firstPart: Command[] = [
      { commandId: 'p-buy', type: 'BuyStock', qty: 1500 },
      { commandId: 'p-borrow', type: 'Borrow', amountYen: 200_000 },
      { commandId: 'p-close-0', type: 'AdvanceMonth' },
    ];
    const secondPart: Command[] = [
      { commandId: 'p-buy-more', type: 'BuyStock', qty: 300 },
      { commandId: 'p-repay', type: 'Repay', contractId: 'L-000001', amountYen: 50_000 },
      { commandId: 'p-close-1', type: 'AdvanceMonth' },
    ];

    function play(commands: Command[]): GameState {
      let state = createGame(config);
      for (const command of commands) {
        const result = dispatch(state, command);
        if (!result.ok) throw new Error(`${command.commandId}: ${result.error.code} ${result.error.message}`);
        state = result.state;
      }
      return state;
    }

    let prefix = createGame(config);
    for (const command of firstPart) {
      const result = dispatch(prefix, command);
      if (!result.ok) throw new Error(result.error.message);
      prefix = result.state;
    }
    const serializedPrefix = serializeState(prefix);
    const restored = deserializeState(serializedPrefix);
    expect(serializeState(restored)).toBe(serializedPrefix);
    expect(getView(restored).positionQty).toBe(getView(prefix).positionQty);

    let originalContinued = prefix;
    let restoredContinued = restored;
    for (const command of secondPart) {
      const a = dispatch(originalContinued, command);
      const b = dispatch(restoredContinued, command);
      if (!a.ok) throw new Error(a.error.message);
      if (!b.ok) throw new Error(b.error.message);
      originalContinued = a.state;
      restoredContinued = b.state;
    }
    expect(serializeState(restoredContinued)).toBe(serializeState(originalContinued));

    const replayed = play([...firstPart, ...secondPart]);
    expect(serializeState(replayed)).toBe(serializeState(originalContinued));
    const repeated = play([...firstPart, ...secondPart]);
    expect(serializeState(repeated)).toBe(serializeState(replayed));

    expect(originalContinued.contracts.map((c) => c.terms)).toEqual(prefix.contracts.map((c) => c.terms));
  });

  it('rejects malformed save data instead of restoring a corrupt game', () => {
    expect(() => deserializeState('not json')).toThrow();
    expect(() => deserializeState('{}')).toThrow();
    const saved = serializeState(createGame(flatReferenceConfig([800, 800])));
    const tampered = JSON.parse(saved) as any;
    tampered.position.qty = -1;
    expect(() => deserializeState(JSON.stringify(tampered))).toThrow();
  });

  it('rejects deleted or structurally tampered receipts, journal, contract sequence and month reports', () => {
    let state = newGame(flatReferenceConfig(new Array(4).fill(800), (c) => { c.initialCashYen = 3_000_000; }));
    state = run(state, { type: 'BuyStock', qty: 1500 }).state;
    state = run(state, { type: 'Borrow', amountYen: 200_000 }).state;
    state = run(state, { type: 'AdvanceMonth' }).state;
    const validSaved = serializeState(state);
    expect(() => deserializeState(validSaved)).not.toThrow();
    const base = JSON.parse(validSaved) as any;
    expect(Object.keys(base.receipts).length).toBe(base.revision);
    expect(base.contracts.length).toBe(1);
    expect(base.monthReports.length).toBe(1);
    expect(base.journal.length).toBeGreaterThan(0);
    const receiptKey = Object.keys(base.receipts)[0]!;

    const expectInvalid = (mutate: (copy: any) => void, label: string): void => {
      const copy = structuredClone(base);
      mutate(copy);
      let thrown: unknown;
      try {
        deserializeState(JSON.stringify(copy));
      } catch (error) {
        thrown = error;
      }
      expect(thrown, label).toBeInstanceOf(RuleError);
      if (thrown instanceof RuleError) expect(thrown.code, label).toBe('INVALID_SAVE');
    };

    expectInvalid((copy) => { delete copy.nextContractNumber; }, 'missing nextContractNumber');
    expectInvalid((copy) => { copy.nextContractNumber = 1; }, 'nextContractNumber collides with L-000001');
    expectInvalid((copy) => { copy.nextContractNumber = 3; }, 'nextContractNumber skips a sequence');
    expectInvalid((copy) => { delete copy.position; }, 'missing position');
    expectInvalid((copy) => { delete copy.contracts; }, 'missing contracts');
    expectInvalid((copy) => { copy.contracts[0].terms.contractId = 'L-2'; }, 'malformed contract id');
    expectInvalid((copy) => { copy.contracts[0].terms.contractId = 'L-000002'; }, 'contract id out of sequence');

    expectInvalid((copy) => { delete copy.journal; }, 'missing journal');
    expectInvalid((copy) => { copy.journal = {}; }, 'journal object');
    expectInvalid((copy) => { copy.journal[0].type = 42; }, 'journal type');
    expectInvalid((copy) => { copy.journal[0].details = null; }, 'journal details null');
    expectInvalid((copy) => { copy.journal[0].details = []; }, 'journal details array');

    expectInvalid((copy) => { delete copy.receipts; }, 'missing receipts');
    expectInvalid((copy) => { copy.receipts = []; }, 'array receipts');
    expectInvalid((copy) => { copy.receipts = null; }, 'null receipts');
    expectInvalid((copy) => { delete copy.receipts[receiptKey]; }, 'deleted receipt entry');
    expectInvalid((copy) => { copy.receipts[receiptKey].commandId = 'not-the-key'; }, 'receipt key mismatch');
    expectInvalid((copy) => { copy.receipts[receiptKey].commandType = 'NotACommand'; }, 'receipt command type');
    expectInvalid((copy) => { copy.receipts[receiptKey].commandFingerprint = 'not json'; }, 'receipt fingerprint JSON');
    expectInvalid((copy) => { copy.receipts[receiptKey].commandFingerprint = '{"type":"AdvanceMonth"}'; }, 'receipt fingerprint type');
    expectInvalid((copy) => { copy.receipts[receiptKey].revision = copy.revision + 1; }, 'receipt future revision');
    expectInvalid((copy) => { copy.receipts[receiptKey].summary = []; }, 'receipt summary array');
    expectInvalid((copy) => { copy.receipts[receiptKey].events = {}; }, 'receipt events object');
    expectInvalid((copy) => { copy.receipts[receiptKey].events[0].details = []; }, 'receipt event details array');

    expectInvalid((copy) => { delete copy.monthReports; }, 'missing monthReports');
    expectInvalid((copy) => { copy.monthReports[0].cashYen = 'bad'; }, 'report cash type');
    expectInvalid((copy) => { copy.monthReports[0].monthIndex = 99; }, 'report month index');
    expectInvalid((copy) => { copy.monthReports[0].events = null; }, 'report events null');
    expectInvalid((copy) => { copy.monthReports[0].contracts = {}; }, 'report contracts object');
    expectInvalid((copy) => { copy.monthReports[0].contracts[0].status = 'weird'; }, 'report contract status');

    // A structurally valid save still restores and can be used.
    const restored = deserializeState(validSaved);
    expect(restored.revision).toBe(state.revision);
    expect(restored.receipts).toEqual(state.receipts);
    expect(restored.monthReports).toEqual(state.monthReports);
  });

  it('keeps state-mutating market and credit internals out of the public index', () => {
    expect(Object.keys(publicApi)).not.toContain('executeLadderTrade');
    expect(Object.keys(publicApi)).not.toContain('originateLoan');
    expect(Object.keys(publicApi)).not.toContain('repayContract');
    expect(Object.keys(publicApi)).toContain('dispatch');
    expect(Object.keys(publicApi)).toContain('getView');
  });
});
