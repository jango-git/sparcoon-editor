import type { FXExpr, FXRampExpr } from "../ir/FXExpr";
import { pureRaw } from "../ir/FXExprBuilder";
import { CONSTANT_VECTOR_COMPONENTS, type FXConstantArray } from "./constantStorage.Internal";

/**
 * What the length of a ramp array is a multiple of, in vectors. The length is in the code, so
 * programs whose ramps have about as many knots share it, at the cost of the vectors left empty.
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

  /** Adds `expr`'s numbers and gives its range: its first vector, and how many segments it has. */
  public add({ type, start, segments }: FXRampExpr): readonly [number, number] {
    const first = this.numbers.length / CONSTANT_VECTOR_COMPONENTS;
    if (type.components === 1) {
      segments.forEach(({ position, inverseSpan, value }, index) => {
        this.push([position, inverseSpan, value[0] ?? 0, index === 0 ? (start[0] ?? 0) : 0]);
      });
    } else {
      this.push(start);
      for (const { position, inverseSpan, value } of segments) {
        this.push([position, inverseSpan]);
        this.push(value);
      }
    }
    return [first, segments.length];
  }

  /** The value at `t` of `expr`, whose range `range` reads. */
  public read({ type, segments }: FXRampExpr, t: FXExpr, range: FXExpr): FXExpr {
    const scalar = type.components === 1;
    const functionName = `${scalar ? "fxRamp" : "fxVectorRamp"}${this.name}`;
    this.usedFunctions.add(
      scalar ? scalarRampGLSL(functionName, this.name) : vectorRampGLSL(functionName, this.name),
    );
    const swizzle =
      scalar || type.components === CONSTANT_VECTOR_COMPONENTS
        ? ""
        : `.${"xyzw".slice(0, type.components)}`;
    return pureRaw(type, "glsl", `${functionName}($0, $1)${swizzle}`, segments.length, t, range);
  }

  /** Adds one vector, the components `values` lacks zero. */
  private push(values: readonly number[]): void {
    for (let component = 0; component < CONSTANT_VECTOR_COMPONENTS; component += 1) {
      this.numbers.push(values[component] ?? 0);
    }
  }
}

/**
 * The scalar ramp of `range` in `array` at `t`: a vector a segment, its position, inverse span and
 * value, the first one's fourth component the start. Segments lie in order, so the first one past
 * `t` ends it: it and the rest would leave the value as it is.
 */
function scalarRampGLSL(functionName: string, array: string): string {
  return `float ${functionName}(float t, vec2 range) {
  int first = int(range.x);
  int end = first + int(range.y);
  float value = ${array}[first].w;
  for (int i = first; i < end; i++) {
    vec4 segment = ${array}[i];
    if (t <= segment.x) break;
    value = mix(value, segment.z, clamp((t - segment.x) * segment.y, 0.0, 1.0));
  }
  return value;
}`;
}

/** The same of a vector ramp: the start, then two vectors a segment, its span and its value. */
function vectorRampGLSL(functionName: string, array: string): string {
  return `vec4 ${functionName}(float t, vec2 range) {
  int first = int(range.x);
  int end = first + 2 * int(range.y);
  vec4 value = ${array}[first];
  for (int i = first + 1; i < end; i += 2) {
    vec4 segment = ${array}[i];
    if (t <= segment.x) break;
    value = mix(value, ${array}[i + 1], clamp((t - segment.x) * segment.y, 0.0, 1.0));
  }
  return value;
}`;
}
