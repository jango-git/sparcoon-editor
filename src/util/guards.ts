/** Runtime type-guards / coercers for defending against corrupt persisted JSON; the `as*` helpers
 *  return the fallback on a malformed value rather than propagating it. */

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && Object(value) === value && !Array.isArray(value);
}

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** `value` as a number, a numeric string read as one, or `undefined` when that is not finite. */
export function parseFiniteNumber(value: unknown): number | undefined {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** The first three numbers of an array as a vector, or `undefined` when one is missing or not
 *  finite. */
export function asVec3(value: unknown): readonly [number, number, number] | undefined {
  const [x, y, z] = Array.isArray(value) ? (value as unknown[]) : [];
  return isFiniteNumber(x) && isFiniteNumber(y) && isFiniteNumber(z) ? [x, y, z] : undefined;
}

export function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

export function asFiniteNumber(value: unknown, fallback: number): number {
  return isFiniteNumber(value) ? value : fallback;
}

/** A non-empty string, or `undefined` (a cleared/absent reference) for anything else. */
export function asOptionalString(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}
