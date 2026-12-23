/**
 * Drawing the effects with changed copies of their own materials: a variant has the vertex stage
 * and the uniforms of its source, so it moves and animates with it, and another fragment shader.
 */

import {
  type Material,
  type MaterialParameters,
  Mesh,
  type Object3D,
  ShaderMaterial,
  UniformsLib,
  UniformsUtils,
} from "three";

// Material `onBeforeRender` is called by three but missing from `@types/three` 0.157. The runtime's
// Depth Fade binds camera depth through it.
type DrawHooked = Material & { onBeforeRender?: unknown };

/** The variants of one kind, built once per source material and disposed with it. */
export class MaterialVariants {
  /* `undefined` marks a source without a variant, which is left as drawn. */
  private readonly variants = new WeakMap<ShaderMaterial, ShaderMaterial | undefined>();

  constructor(private readonly build: (source: ShaderMaterial) => ShaderMaterial | undefined) {}

  /** Runs `draw` with the variants in place of the materials of every visible mesh under `root`. */
  public drawn<T>(root: Object3D, draw: () => T): T {
    const swapped: [Mesh, Material][] = [];
    root.traverseVisible((object) => {
      if (!(object instanceof Mesh) || !(object.material instanceof ShaderMaterial)) {
        return;
      }
      const variant = this.variantOf(object.material);
      if (variant !== undefined) {
        swapped.push([object, object.material]);
        object.material = variant;
      }
    });
    try {
      return draw();
    } finally {
      for (const [mesh, material] of swapped) {
        mesh.material = material;
      }
    }
  }

  private variantOf(source: ShaderMaterial): ShaderMaterial | undefined {
    if (this.variants.has(source)) {
      return this.variants.get(source);
    }
    const variant = this.build(source);
    this.variants.set(source, variant);
    /* A structural edit replaces and disposes the emitter's material; its variant goes with it. */
    source.addEventListener("dispose", () => {
      variant?.dispose();
      this.variants.delete(source);
    });
    return variant;
  }
}

/**
 * A copy of `source` that draws with `fragmentShader`, blended as `blending` says. `kind` tells its
 * program from those of other variants. Built field by field rather than cloned: `clone` would copy
 * the uniforms, textures included.
 */
export function materialVariant(
  source: ShaderMaterial,
  kind: string,
  fragmentShader: string,
  blending: MaterialParameters,
): ShaderMaterial {
  const variant = new ShaderMaterial({
    name: `${source.name}-${kind}`,
    /* A lit material's light slots are three's to fill per render, from the lights of what is
       drawn: shared, a draw of the effects alone would leave the source's without its lights. */
    uniforms: source.lights
      ? { ...source.uniforms, ...UniformsUtils.clone(UniformsLib.lights) }
      : source.uniforms,
    defines: { ...source.defines },
    vertexShader: source.vertexShader,
    fragmentShader,
    fog: source.fog,
    lights: source.lights,
    alphaHash: source.alphaHash,
    side: source.side,
    forceSinglePass: true,
    depthTest: true,
    ...blending,
  });
  variant.extensions = { ...source.extensions };
  variant.glslVersion = source.glslVersion;
  const key = source.customProgramCacheKey();
  variant.customProgramCacheKey = (): string => `${kind}_${key}`;
  const hook = (source as DrawHooked).onBeforeRender;
  if (typeof hook === "function") {
    (variant as DrawHooked).onBeforeRender = hook;
  }
  return variant;
}
