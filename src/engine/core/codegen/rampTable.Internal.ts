import type { FXExpr, FXRampExpr, FXRampPiece } from "../ir/FXExpr";
import { pureRaw } from "../ir/FXExprBuilder";
import { componentSwizzle } from "../socket/FXValueType";
import { CONSTANT_VECTOR_COMPONENTS, type FXConstantArray } from "./constantStorage.Internal";

/**
 * What the length of a ramp array is a multiple of, in vectors. The length is in the code, so
 * programs whose ramps have about as many pieces share it, at the cost of the vectors left empty.
 */
const LENGTH_STEP = 32;

/** The ramps of a program in one vec4 array, and the GLSL functions evaluating them. */
export class FXRampTable {
  private readonly numbers: number[] = [];
  private readonly usedFunctions = new Set<string>();

  constructor(private readonly name: string) {}

  public get array(): FXConstantArray {
    const vectors = this.numbers.length / CONSTANT_VECTOR_COMPONENTS;
    const length = Math.ceil(vectors / LENGTH_STEP) * LENGTH_STEP;
    const size = length * CONSTANT_VECTOR_COMPONENTS;
    return {
      name: this.name,
      length,
      values: Array.from({ length: size }, (_, index) => this.numbers[index] ?? 0),
    };
  }

  public get functions(): readonly string[] {
    return [...this.usedFunctions];
  }

  /** Adds `expr`'s numbers and gives its range: its first vector, and how many pieces it has. */
  public add({ type, start, pieces }: FXRampExpr): readonly [number, number] {
    const first = this.numbers.length / CONSTANT_VECTOR_COMPONENTS;
    if (type.components === 1) {
      this.addScalar(start[0] ?? 0, pieces);
    } else {
      this.addVector(start, pieces);
    }
    return [first, pieces.length];
  }

  /** The value at `t` of `expr`, whose range `range` reads. */
  public read({ type, pieces }: FXRampExpr, t: FXExpr, range: FXExpr): FXExpr {
    const scalar = type.components === 1;
    const functionName = `${scalar ? "fxRamp" : "fxVectorRamp"}${this.name}`;
    this.usedFunctions.add(
      scalar ? scalarRampGLSL(functionName, this.name) : vectorRampGLSL(functionName, this.name),
    );
    const swizzle =
      scalar || type.components === CONSTANT_VECTOR_COMPONENTS
        ? ""
        : `.${componentSwizzle(0, type.components)}`;
    return pureRaw(type, "glsl", `${functionName}($0, $1)${swizzle}`, pieces.length, t, range);
  }

  /** Two vectors a piece: its span and the first two powers, then the third and the value before. */
  private addScalar(start: number, pieces: readonly FXRampPiece[]): void {
    let before = start;
    for (const { position, inverseSpan, coefficients } of pieces) {
      requireDegree(coefficients.length, 3);
      const [first = 0, second = 0, third = 0] = coefficients.map(([value = 0]) => value);
      this.push([position, inverseSpan, first, second]);
      this.push([third, before]);
      before += first + second + third;
    }
  }

  /** The start, then two vectors a piece: its span, and the value past it. */
  private addVector(start: readonly number[], pieces: readonly FXRampPiece[]): void {
    this.push(start);
    let before = start;
    for (const { position, inverseSpan, coefficients } of pieces) {
      requireDegree(coefficients.length, 1);
      before = before.map((value, channel) => value + (coefficients[0]?.[channel] ?? 0));
      this.push([position, inverseSpan]);
      this.push(before);
    }
  }

  /** Adds one vector, the components `values` lacks zero. */
  private push(values: readonly number[]): void {
    for (let component = 0; component < CONSTANT_VECTOR_COMPONENTS; component += 1) {
      this.numbers.push(values[component] ?? 0);
    }
  }
}

/** Every ramp of a width is stored in one form, so that the code does not depend on its numbers. */
function requireDegree(degree: number, stored: number): void {
  if (degree > stored) {
    throw new Error(
      `FXRampTable: a piece of degree ${String(degree)} does not fit the stored ${String(stored)}`,
    );
  }
}

/**
 * The scalar ramp of `range` in `array` at `t`: the cubic of the last piece `t` is past, or of the
 * first one, over the value before it. See `addScalar` for the vectors.
 */
function scalarRampGLSL(functionName: string, array: string): string {
  return `float ${functionName}(float t, vec2 range) {
  int piece = int(range.x);
  int end = piece + 2 * int(range.y);
  for (int next = piece + 2; next < end; next += 2) {
    if (t <= ${array}[next].x) break;
    piece = next;
  }
  vec4 head = ${array}[piece];
  vec4 tail = ${array}[piece + 1];
  float u = clamp((t - head.x) * head.y, 0.0, 1.0);
  return tail.y + ((tail.x * u + head.w) * u + head.z) * u;
}`;
}

/** The same of a vector ramp, whose pieces are lines. See `addVector` for the vectors. */
function vectorRampGLSL(functionName: string, array: string): string {
  return `vec4 ${functionName}(float t, vec2 range) {
  int piece = int(range.x) + 1;
  int end = piece + 2 * int(range.y);
  for (int next = piece + 2; next < end; next += 2) {
    if (t <= ${array}[next].x) break;
    piece = next;
  }
  vec4 span = ${array}[piece];
  float u = clamp((t - span.x) * span.y, 0.0, 1.0);
  return mix(${array}[piece - 1], ${array}[piece + 1], u);
}`;
}
