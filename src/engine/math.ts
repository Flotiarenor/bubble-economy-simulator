import { InvariantError, RuleError } from './errors';

export const BP = 10_000;
export const MAX_SAFE = Number.MAX_SAFE_INTEGER;

export function assertSafeInteger(value: number, label: string): void {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isSafeInteger(value)) {
    throw new InvariantError(`${label} must be a finite safe integer, got ${String(value)}`);
  }
}

export function assertNonNegativeSafeInteger(value: number, label: string): void {
  assertSafeInteger(value, label);
  if (value < 0) {
    throw new InvariantError(`${label} must be non-negative, got ${value}`);
  }
}

export function requireSafeInteger(value: number, label: string, code = 'INVALID_NUMBER'): void {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isSafeInteger(value)) {
    throw new RuleError(code, `${label} must be a finite safe integer`);
  }
}

export function requirePositiveSafeInteger(value: number, label: string, code = 'INVALID_NUMBER'): void {
  requireSafeInteger(value, label, code);
  if (value <= 0) {
    throw new RuleError(code, `${label} must be positive`);
  }
}

export function clampInt(value: number, min: number, max: number): number {
  assertSafeInteger(value, 'clamp value');
  assertSafeInteger(min, 'clamp minimum');
  assertSafeInteger(max, 'clamp maximum');
  if (min > max) throw new InvariantError(`Invalid clamp range: ${min} > ${max}`);
  return Math.min(max, Math.max(min, value));
}

export function safeAdd(a: number, b: number, label = 'sum'): number {
  assertSafeInteger(a, `${label} left operand`);
  assertSafeInteger(b, `${label} right operand`);
  const result = a + b;
  if (!Number.isSafeInteger(result)) {
    throw new RuleError('OVERFLOW', `${label} exceeds the safe integer range`);
  }
  return result;
}

export function safeSub(a: number, b: number, label = 'difference'): number {
  assertSafeInteger(a, `${label} left operand`);
  assertSafeInteger(b, `${label} right operand`);
  const result = a - b;
  if (!Number.isSafeInteger(result)) {
    throw new RuleError('OVERFLOW', `${label} exceeds the safe integer range`);
  }
  return result;
}

export function safeMul(a: number, b: number, label = 'product'): number {
  assertSafeInteger(a, `${label} left operand`);
  assertSafeInteger(b, `${label} right operand`);
  if (a === 0 || b === 0) return 0;
  if (Math.abs(a) > Math.floor(MAX_SAFE / Math.abs(b))) {
    throw new RuleError('OVERFLOW', `${label} exceeds the safe integer range`);
  }
  const result = a * b;
  if (!Number.isSafeInteger(result)) {
    throw new RuleError('OVERFLOW', `${label} exceeds the safe integer range`);
  }
  return result;
}

function gcd(a: number, b: number): number {
  let x = a;
  let y = b;
  while (y !== 0) {
    const r = x % y;
    x = y;
    y = r;
  }
  return x;
}

/**
 * floor(a*b/c) for non-negative safe integers, avoiding unsafe intermediate
 * products by cancelling factors with c first. Our money/rate/bp products all
 * reduce to a safe result; if not, the caller receives OVERFLOW rather than a
 * silently rounded number.
 */
function reducedProduct(a: number, b: number, c: number, label: string): { product: number; divisor: number } {
  assertNonNegativeSafeInteger(a, `${label} a`);
  assertNonNegativeSafeInteger(b, `${label} b`);
  assertNonNegativeSafeInteger(c, `${label} divisor`);
  if (c === 0) throw new RuleError('DIVISION_BY_ZERO', `${label}: divisor is zero`);

  let aa = a;
  let bb = b;
  let cc = c;

  let g = gcd(aa, cc);
  aa /= g;
  cc /= g;
  g = gcd(bb, cc);
  bb /= g;
  cc /= g;

  if (aa !== 0 && bb > Math.floor(MAX_SAFE / aa)) {
    throw new RuleError('OVERFLOW', `${label} exceeds the safe integer range`);
  }
  return { product: aa * bb, divisor: cc };
}

export function mulDivFloorUnsigned(a: number, b: number, c: number, label = 'mulDiv'): number {
  const { product, divisor } = reducedProduct(a, b, c, label);
  // Division cannot increase the value, so product/divisor is safe if product is.
  return Math.floor(product / divisor);
}

export function mulDivCeilUnsigned(a: number, b: number, c: number, label = 'mulDiv'): number {
  const { product, divisor } = reducedProduct(a, b, c, label);
  const quotient = Math.floor(product / divisor);
  return product % divisor === 0 ? quotient : safeAdd(quotient, 1, label);
}

export function mulDivRoundUnsigned(a: number, b: number, c: number, label = 'mulDiv'): number {
  const { product, divisor } = reducedProduct(a, b, c, label);
  const quotient = Math.floor(product / divisor);
  const remainder = product % divisor;
  // Compare 2*remainder >= divisor without overflowing when divisor is very large.
  const roundUp = remainder >= divisor - remainder;
  return roundUp ? safeAdd(quotient, 1, label) : quotient;
}

/** round(value * multiplier / divisor) with signed value. Multiplier/divisor are non-negative. */
export function mulDivRoundSigned(value: number, multiplier: number, divisor: number, label = 'mulDiv'): number {
  assertSafeInteger(value, `${label} value`);
  assertNonNegativeSafeInteger(multiplier, `${label} multiplier`);
  const rounded = mulDivRoundUnsigned(Math.abs(value), multiplier, divisor, label);
  return value < 0 ? -rounded : rounded;
}

/** Truncation toward zero of (value * multiplier / positiveDivisor), used for bp deviations. */
export function mulDivTruncSigned(value: number, multiplier: number, divisor: number, label = 'mulDiv'): number {
  assertSafeInteger(value, `${label} value`);
  assertNonNegativeSafeInteger(multiplier, `${label} multiplier`);
  const { product, divisor: reducedDivisor } = reducedProduct(Math.abs(value), multiplier, divisor, label);
  const quotient = Math.floor(product / reducedDivisor);
  return value < 0 ? -quotient : quotient;
}

export function priceDeviationBp(priceYen: number, referenceYen: number): number {
  requireNonNegativePrice(priceYen, 'price');
  requireNonNegativePrice(referenceYen, 'reference price');
  return mulDivTruncSigned(priceYen - referenceYen, BP, referenceYen, 'price deviation');
}

export function requireNonNegativePrice(value: number, label: string): void {
  requireSafeInteger(value, label, 'INVALID_PRICE');
  if (value < 0) throw new RuleError('INVALID_PRICE', `${label} must be non-negative`);
}

export function maxZero(value: number): number {
  return Math.max(0, value);
}
