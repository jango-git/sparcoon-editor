import { FX_VALUE_TYPES } from "../socket/FXValueType";
import type { FXExpr, FXRampExpr } from "./FXExpr";
import { lit, mul, sub } from "./FXExprBuilder";

/**
 * A ramp as the arithmetic it stands for: each segment a `mix` of what is before it to its value by
 * the clamped position in its span. How it prints and what it costs wherever its numbers stay in
 * the code.
 */
export function rampArithmetic({ type, t, start, segments }: FXRampExpr): FXExpr {
  const literal = (values: readonly number[]): FXExpr => ({ kind: "lit", type, values });
  return segments.reduce<FXExpr>((value, segment) => {
    const position = mul(sub(t, lit(segment.position)), lit(segment.inverseSpan));
    const weight: FXExpr = {
      kind: "call",
      type: FX_VALUE_TYPES.float,
      fn: "clamp",
      args: [position, lit(0), lit(1)],
    };
    return { kind: "call", type, fn: "mix", args: [value, literal(segment.value), weight] };
  }, literal(start));
}
