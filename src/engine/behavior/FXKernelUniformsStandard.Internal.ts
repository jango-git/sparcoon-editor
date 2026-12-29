import {
  FX_TRANSFORM_FEEDBACK_BIRTH_AGE_COUNT_UNIFORM,
  FX_TRANSFORM_FEEDBACK_BIRTH_AGES_UNIFORM,
  FX_TRANSFORM_FEEDBACK_CAPACITY_UNIFORM,
  FX_TRANSFORM_FEEDBACK_DELTA_TIME_UNIFORM,
  FX_TRANSFORM_FEEDBACK_INHERITED_UNIFORM,
  FX_TRANSFORM_FEEDBACK_INVERSE_VIEW_PROJECTION_UNIFORM,
  FX_TRANSFORM_FEEDBACK_MODEL_MATRIX_UNIFORM,
  FX_TRANSFORM_FEEDBACK_OBJECT_ANGULAR_VELOCITY_UNIFORM,
  FX_TRANSFORM_FEEDBACK_OBJECT_VELOCITY_UNIFORM,
  FX_TRANSFORM_FEEDBACK_QUALITY_UNIFORM,
  FX_TRANSFORM_FEEDBACK_RAND_SEED_UNIFORM,
  FX_TRANSFORM_FEEDBACK_SCENE_DEPTH_FRAME_UNIFORM,
  FX_TRANSFORM_FEEDBACK_SCENE_DEPTH_UNIFORM,
  FX_TRANSFORM_FEEDBACK_SIMULATION_MATRIX_UNIFORM,
  FX_TRANSFORM_FEEDBACK_SIMULATION_MOTION_UNIFORM,
  FX_TRANSFORM_FEEDBACK_SPAWN_ID_BASE_UNIFORM,
  FX_TRANSFORM_FEEDBACK_SPAWN_RANGE_COUNT_UNIFORM,
  FX_TRANSFORM_FEEDBACK_SPAWN_RANGE_START_UNIFORM,
  FX_TRANSFORM_FEEDBACK_VIEW_PROJECTION_UNIFORM,
} from "sparcoon";
import { FX_RENDER_BUDGET_MINIMUMS, fxPackedShape, packedVectors } from "sparcoon/editor";

import { componentSwizzle } from "../core/socket/FXValueType";
import { FX_INHERIT_VECTOR_COMPONENTS } from "./FXInherit";

export interface FXKernelUniform {
  readonly name: string;
  readonly glslTypeName: string;
  readonly length?: number;
}

export function kernelUniformDeclaration(uniform: FXKernelUniform): string {
  const length = uniform.length === undefined ? "" : `[${uniform.length.toString()}]`;
  return `uniform ${uniform.glslTypeName} ${uniform.name}${length};`;
}

/**
 * The inherited uniform of a program whose births inherit `stride` floats: whole vec4s (see
 * `FX_TRANSFORM_FEEDBACK_INHERITED_UNIFORM`), the runtime's to set every pass. Absent when they
 * inherit nothing - the runtime's upload then finds no uniform, and does nothing.
 */
export function inheritedUniform(stride: number): FXKernelUniform | undefined {
  return stride === 0
    ? undefined
    : {
        name: FX_TRANSFORM_FEEDBACK_INHERITED_UNIFORM,
        glslTypeName: "vec4",
        length: Math.ceil(stride / FX_INHERIT_VECTOR_COMPONENTS),
      };
}

/** Float `offset` of the inherited uniform, `components` long, as one GLSL read: a value never
 *  crosses a vec4 (see `planInherits`), so it is one element's swizzle. */
export function inheritedUniformRead(offset: number, components: number): string {
  const element = Math.floor(offset / FX_INHERIT_VECTOR_COMPONENTS);
  const first = offset % FX_INHERIT_VECTOR_COMPONENTS;
  const swizzle = componentSwizzle(first, components);
  return `${FX_TRANSFORM_FEEDBACK_INHERITED_UNIFORM}[${element.toString()}].${swizzle}`;
}

// Contract uniforms from the runtime layout. Always declared, even if the graph does not read them.
export const FIXED_UNIFORMS: readonly FXKernelUniform[] = [
  { glslTypeName: "int", name: FX_TRANSFORM_FEEDBACK_SPAWN_RANGE_START_UNIFORM },
  { glslTypeName: "int", name: FX_TRANSFORM_FEEDBACK_SPAWN_RANGE_COUNT_UNIFORM },
  { glslTypeName: "int", name: FX_TRANSFORM_FEEDBACK_SPAWN_ID_BASE_UNIFORM },
  { glslTypeName: "int", name: FX_TRANSFORM_FEEDBACK_BIRTH_AGE_COUNT_UNIFORM },
  { glslTypeName: "vec2", name: FX_TRANSFORM_FEEDBACK_BIRTH_AGES_UNIFORM },
  { glslTypeName: "int", name: FX_TRANSFORM_FEEDBACK_CAPACITY_UNIFORM },
  { glslTypeName: "int", name: FX_TRANSFORM_FEEDBACK_RAND_SEED_UNIFORM },
  { glslTypeName: "float", name: FX_TRANSFORM_FEEDBACK_DELTA_TIME_UNIFORM },
  { glslTypeName: "float", name: FX_TRANSFORM_FEEDBACK_QUALITY_UNIFORM },
  { glslTypeName: "mat4", name: FX_TRANSFORM_FEEDBACK_MODEL_MATRIX_UNIFORM },
  { glslTypeName: "vec3", name: FX_TRANSFORM_FEEDBACK_OBJECT_VELOCITY_UNIFORM },
  { glslTypeName: "vec3", name: FX_TRANSFORM_FEEDBACK_OBJECT_ANGULAR_VELOCITY_UNIFORM },
];

/** The contract uniforms of the simulation space, by the field of the emitter's transform each
 *  holds: declared only by a phase of an emitter-space kernel that reads it. */
export const SIMULATION_SPACE_UNIFORMS: Readonly<Partial<Record<string, FXKernelUniform>>> = {
  simulationMatrix: {
    glslTypeName: "mat4",
    name: FX_TRANSFORM_FEEDBACK_SIMULATION_MATRIX_UNIFORM,
  },
  simulationMotion: {
    glslTypeName: "mat4",
    name: FX_TRANSFORM_FEEDBACK_SIMULATION_MOTION_UNIFORM,
  },
};

/** The contract uniforms of the scene depth, declared only by a phase that reads it - their nine
 *  vectors would otherwise count against every program's budget. */
export const SCENE_DEPTH_UNIFORMS: readonly FXKernelUniform[] = [
  { glslTypeName: "sampler2D", name: FX_TRANSFORM_FEEDBACK_SCENE_DEPTH_UNIFORM },
  { glslTypeName: "mat4", name: FX_TRANSFORM_FEEDBACK_VIEW_PROJECTION_UNIFORM },
  { glslTypeName: "mat4", name: FX_TRANSFORM_FEEDBACK_INVERSE_VIEW_PROJECTION_UNIFORM },
  { glslTypeName: "vec4", name: FX_TRANSFORM_FEEDBACK_SCENE_DEPTH_FRAME_UNIFORM },
];

/** Merges both phases' uniforms by name. Same name with a different type throws. */
export function mergeUniforms(
  spawn: readonly FXKernelUniform[],
  update: readonly FXKernelUniform[],
): FXKernelUniform[] {
  const byName = new Map<string, FXKernelUniform>();
  for (const uniform of [...spawn, ...update]) {
    const existing = byName.get(uniform.name);
    if (existing === undefined) {
      byName.set(uniform.name, uniform);
    } else if (existing.glslTypeName !== uniform.glslTypeName) {
      throw new Error(
        `mergeUniforms: uniform "${uniform.name}" declared differently across spawn/update ` +
          `(${existing.glslTypeName} vs ${uniform.glslTypeName})`,
      );
    }
  }
  return [...byName.values()];
}

/** The uniform vectors `uniforms` take by the runtime's packing rule. A sampler takes a texture
 *  unit, no vector. */
export function kernelUniformVectors(uniforms: readonly FXKernelUniform[]): number {
  const types = uniforms
    .flatMap((uniform) => new Array<string>(uniform.length ?? 1).fill(uniform.glslTypeName))
    .filter((type) => !type.startsWith("sampler"));
  return packedVectors(types.map(fxPackedShape));
}

/**
 * Whether draw uniforms fit a fused transform-feedback program (WebGL2 only, a vertex shader)
 * beside its contract uniforms and `graphUniforms` (the bindings and draw uniforms both its phases
 * declare so far): against Standard's vertex uniform vectors.
 */
export function transformFeedbackUniformBudget(
  graphUniforms: readonly FXKernelUniform[],
): (drawUniforms: readonly { readonly glslTypeName: string }[]) => boolean {
  return (drawUniforms) =>
    kernelUniformVectors([
      ...FIXED_UNIFORMS,
      ...graphUniforms,
      ...drawUniforms.map((type) => ({ name: "", glslTypeName: type.glslTypeName })),
    ]) <= FX_RENDER_BUDGET_MINIMUMS.standard.vertexUniformVectors;
}
