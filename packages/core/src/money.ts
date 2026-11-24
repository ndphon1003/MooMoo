/** An amount in Vietnamese đồng. Always a whole number: no decimals anywhere in money code. */
export type Vnd = number;

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MoneyError';
  }
}

export function assertVnd(value: number, what: string): void {
  if (!Number.isSafeInteger(value))
    throw new MoneyError(`${what} must be a whole number of đồng, got ${value}`);
}

/**
 * Split `total` into whole-đồng parts proportional to `weights`, using the largest remainder method.
 * The parts always add up to exactly `total`. Leftover đồng go to the largest fractional remainders;
 * ties go to the earlier index, so the result is deterministic.
 */
export function allocate(total: Vnd, weights: readonly number[]): Vnd[] {
  assertVnd(total, 'total');
  if (total < 0) throw new MoneyError('total must not be negative');
  if (weights.length === 0) {
    if (total === 0) return [];
    throw new MoneyError('cannot allocate a non-zero total to nobody');
  }
  for (const w of weights) {
    if (!Number.isFinite(w) || w < 0) throw new MoneyError(`weights must be non-negative, got ${w}`);
  }
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum === 0) {
    if (total === 0) return weights.map(() => 0);
    throw new MoneyError('cannot allocate a non-zero total when every weight is zero');
  }

  const exact = weights.map((w) => (total * w) / sum);
  const parts = exact.map(Math.floor);
  let left = total - parts.reduce((a, b) => a + b, 0);
  const order = exact
    .map((x, i) => ({ i, frac: x - Math.floor(x) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) {
    parts[order[k]!.i]! += 1;
  }
  return parts;
}

export function sum(values: readonly Vnd[]): Vnd {
  return values.reduce((a, b) => a + b, 0);
}
