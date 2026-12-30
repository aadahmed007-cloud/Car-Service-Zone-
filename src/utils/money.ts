/**
 * Pure integer-piaster (1 EGP = 100 piasters) monetary math utilities.
 * All internal arithmetic runs on integer piasters to prevent IEEE-754 floating-point drift.
 */

function normalizeZero(value: number): number {
  return Object.is(value, -0) ? 0 : value;
}

/**
 * Converts a currency amount to integer piasters.
 * Non-finite inputs (NaN, Infinity, -Infinity) are returned unchanged to preserve legacy behavior.
 * Uses a scale-aware epsilon for non-negative half-piaster boundaries (e.g. 1.005, 10.005)
 * and Math.round semantics with Number.EPSILON for negative values.
 */
export function toPiasters(value: number): number {
  if (!Number.isFinite(value)) return value;
  const scaled = value * 100;
  const adjusted =
    scaled + (scaled >= 0 ? Number.EPSILON * Math.max(1, Math.abs(scaled)) : Number.EPSILON);
  return normalizeZero(Math.round(adjusted));
}

/**
 * Converts integer piasters back to a currency amount with 2 decimal places.
 * Non-finite inputs are returned unchanged.
 */
export function fromPiasters(piasters: number): number {
  if (!Number.isFinite(piasters)) return piasters;
  return normalizeZero(Math.round(piasters) / 100);
}

/**
 * Rounds a currency amount to 2 decimal places using integer piasters.
 */
export function roundMoney(value: number): number {
  return fromPiasters(toPiasters(value));
}

/**
 * Adds two currency amounts using integer piasters.
 */
export function addMoney(a: number, b: number): number {
  return fromPiasters(toPiasters(a) + toPiasters(b));
}

/**
 * Subtracts the second currency amount from the first using integer piasters.
 */
export function subtractMoney(a: number, b: number): number {
  return fromPiasters(toPiasters(a) - toPiasters(b));
}

/**
 * Sums a list of currency amounts using integer piasters.
 */
export function sumMoney(values: readonly number[]): number {
  let totalPiasters = 0;
  for (const value of values) {
    totalPiasters += toPiasters(value);
  }
  return fromPiasters(totalPiasters);
}

/**
 * Computes `percent`% of `amount` using integer-piaster arithmetic and half-piaster rounding.
 */
export function percentOfMoney(amount: number, percent: number): number {
  if (!Number.isFinite(amount) || !Number.isFinite(percent)) {
    return NaN;
  }
  const amountPiasters = toPiasters(amount);
  const raw = (amountPiasters * percent) / 100;
  const adjusted =
    raw + (raw >= 0 ? Number.EPSILON * Math.max(1, Math.abs(raw)) : Number.EPSILON);
  return fromPiasters(Math.round(adjusted));
}
