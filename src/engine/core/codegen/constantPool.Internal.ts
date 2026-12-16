import type { FXExpr } from "../ir/FXExpr";
import { pureRaw } from "../ir/FXExprBuilder";
import type { FXValueType } from "../socket/FXValueType";
import { isMatrixType, matrixDimension } from "../socket/FXValueType";
import { CONSTANT_VECTOR_COMPONENTS, type FXConstantArray } from "./constantStorage.Internal";

/** A value's room in a pool, and the expression that reads it. */
export interface FXPooledValue {
  readonly read: FXExpr;
  /** Where its components lie, one run a vector, a matrix one a column. */
  readonly runs: readonly FXComponentRun[];
}

/** Neighbouring components of one vector. */
interface FXComponentRun {
  readonly vector: number;
  readonly first: number;
  readonly components: number;
}

/** Values of any numeric type packed into one vec4 array, each in the first vector with room. */
export class FXConstantPool {
  private readonly numbers: number[] = [];
  /** How many components of each vector are taken. */
  private readonly taken: number[] = [];

  constructor(private readonly name: string) {}

  public get array(): FXConstantArray {
    return { name: this.name, length: this.taken.length, values: this.numbers };
  }

  public reserve(type: FXValueType): FXPooledValue {
    const matrix = isMatrixType(type);
    const side = matrix ? matrixDimension(type.components) : type.components;
    const runs = Array.from({ length: matrix ? side : 1 }, () => this.reserveRun(side));
    const reads = runs.map((run) => this.readOf(run)).join(", ");
    const code = matrix ? `${type.glslTypeName}(${reads})` : reads;
    return { read: pureRaw(type, "glsl", code, 0), runs };
  }

  /** Fills `value`'s room with its components, a matrix's column by column. */
  public store({ runs }: FXPooledValue, components: readonly number[]): void {
    const places = runs.flatMap((run) =>
      Array.from(
        { length: run.components },
        (_, index) => run.vector * CONSTANT_VECTOR_COMPONENTS + run.first + index,
      ),
    );
    places.forEach((place, index) => {
      this.numbers[place] = components[index] ?? 0;
    });
  }

  private reserveRun(components: number): FXComponentRun {
    let vector = this.taken.findIndex((taken) => taken + components <= CONSTANT_VECTOR_COMPONENTS);
    if (vector === -1) {
      vector = this.taken.length;
      this.taken.push(0);
      this.numbers.push(...new Array<number>(CONSTANT_VECTOR_COMPONENTS).fill(0));
    }
    const first = this.taken[vector] ?? 0;
    this.taken[vector] = first + components;
    return { vector, first, components };
  }

  private readOf({ vector, first, components }: FXComponentRun): string {
    const swizzle =
      components === CONSTANT_VECTOR_COMPONENTS
        ? ""
        : `.${"xyzw".slice(first, first + components)}`;
    return `${this.name}[${String(vector)}]${swizzle}`;
  }
}
