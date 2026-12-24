import { BP } from '../math';
import type { MultiGameState } from './types';

/**
 * Deterministic 32-bit xorshift PRNG used strictly for gameplay decisions
 * (e.g. short-term loan rollover approval). Never called for prices or world
 * reference paths.
 */
export function nextUint32(state: MultiGameState): number {
  let x = state.rng.state >>> 0;
  if (x === 0) x = 0x6d2b79f5;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  const out = x >>> 0;
  state.rng.state = out;
  state.rng.drawCount += 1;
  return out;
}

/** Returns a deterministic integer in [0, 9999]. */
export function drawBp(state: MultiGameState): number {
  return nextUint32(state) % BP;
}
