/** What a render sink draws: a primitive, a mesh asset or a set of mesh variants. */

import type { FXGeometrySource } from "sparcoon";
import { fxAcquireVariantGeometry } from "sparcoon/helpers";

import type { FXParamMeta } from "../engine/core/nodes/FXSocketSpec";
import { isRecord } from "../util/guards";
import { DEFAULT_RENDER_HOST, type RenderHost } from "./sinkIdentity";

/** Built-in per-particle geometry primitives - a plane is the billboard default, an octagon the
 *  plane less its corners, for a texture empty there. */
export type GeometryKind = "plane" | "octagon" | "box" | "sphere";

export const GEOMETRY_OPTIONS: readonly GeometryKind[] = ["plane", "octagon", "box", "sphere"];
export const DEFAULT_GEOMETRY: GeometryKind = "plane";

/** Normalizes an unknown `geometry` parameter value to a known primitive (a `"mesh:"`-prefixed custom
 *  choice or variants - see {@link coerceGeometrySource} - fall through to the primitive default
 *  here). */
export function coerceGeometry(value: unknown): GeometryKind {
  return (GEOMETRY_OPTIONS as readonly unknown[]).includes(value)
    ? (value as GeometryKind)
    : DEFAULT_GEOMETRY;
}

/** One mesh of a variants geometry, as the sink stores it: a mesh asset of the content library
 *  (`""` until one is picked) and how often a particle draws it relative to the others. */
export interface GeometryVariant {
  readonly mesh: string;
  readonly weight: number;
}

/** The discriminated choice an emitter's or VFX mesh's geometry resolves to: a built-in
 *  primitive, a custom mesh asset from the content library, or several of them, of which each
 *  particle draws one. */
export type GeometrySource =
  | { readonly kind: "primitive"; readonly primitive: GeometryKind }
  | { readonly kind: "custom"; readonly meshAssetName: string }
  | { readonly kind: "variants"; readonly variants: readonly GeometryVariant[] };

/** The `geometry` parameter's stored-value prefix for a custom mesh-asset choice, e.g. `"mesh:wheel"` -
 *  disambiguates a mesh asset from a built-in primitive in the single structural string. */
export const CUSTOM_GEOMETRY_PREFIX = "mesh:";

/** The `geometry` parameter's value choosing variants, listed in {@link RENDER_VARIANTS_PARAM}. */
export const VARIANTS_GEOMETRY = "variants";

/** The surface sink's list of {@link GeometryVariant}s, shown when the geometry is
 *  {@link VARIANTS_GEOMETRY}. */
export const RENDER_VARIANTS_PARAM = "variants";

/** The weight of a newly added variant. */
export const DEFAULT_VARIANT_WEIGHT = 1;

/** Whether `entry` is a {@link GeometryVariant}: a mesh name and a finite weight of 0 or more. */
export function isGeometryVariant(entry: unknown): entry is GeometryVariant {
  return (
    isRecord(entry) &&
    typeof entry["mesh"] === "string" &&
    typeof entry["weight"] === "number" &&
    Number.isFinite(entry["weight"]) &&
    entry["weight"] >= 0
  );
}

/** The well-formed entries of an unknown stored variant list. */
export function coerceGeometryVariants(value: unknown): GeometryVariant[] {
  return Array.isArray(value) ? value.filter(isGeometryVariant) : [];
}

/** Normalizes a render sink's `geometry` (and, for variants, `variants`) parameter values to a
 *  {@link GeometrySource}: a `"mesh:<name>"` value is a custom mesh-asset reference (need not
 *  still exist), {@link VARIANTS_GEOMETRY} the variants listed on a particle emitter's sink,
 *  anything else a primitive. */
export function coerceGeometrySource(
  parameters: Readonly<Record<string, unknown>> | undefined,
  host: RenderHost = DEFAULT_RENDER_HOST,
): GeometrySource {
  const value = parameters?.["geometry"];
  if (typeof value === "string" && value.startsWith(CUSTOM_GEOMETRY_PREFIX)) {
    return { kind: "custom", meshAssetName: value.slice(CUSTOM_GEOMETRY_PREFIX.length) };
  }
  if (value === VARIANTS_GEOMETRY && host === "particle") {
    return {
      kind: "variants",
      variants: coerceGeometryVariants(parameters?.[RENDER_VARIANTS_PARAM]),
    };
  }
  return { kind: "primitive", primitive: coerceGeometry(value) };
}

/**
 * The variants `source` draws, every row of the list so that an index means its row: all of them
 * once one has a mesh, none while none has (the default primitive is drawn then) or for another
 * geometry. A row with no mesh draws the plane and is never picked by weight.
 */
export function drawnGeometryVariants(source: GeometrySource): readonly GeometryVariant[] {
  return source.kind === "variants" && source.variants.some((variant) => variant.mesh !== "")
    ? source.variants
    : [];
}

/**
 * The thresholds `variant-pick` compares a particle's pick in `[0, 1)` with: the share of the
 * weights of `variants` up to each but the last, a row with no mesh weighing 0. A weight of 0 is
 * never drawn, and when every weight is 0 the rows with a mesh count as equal.
 */
export function variantThresholds(variants: readonly GeometryVariant[]): number[] {
  const picked = variants.map((variant) => (variant.mesh === "" ? 0 : variant.weight));
  const weights = picked.some((weight) => weight > 0)
    ? picked
    : variants.map((variant) => (variant.mesh === "" ? 0 : 1));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let running = 0;
  return weights.slice(0, -1).map((weight) => (running += weight) / total);
}

/**
 * Translates a GeometrySource into the artifact's external slot. A custom mesh asset is referenced
 * by name, not embedded. Variants draw the rows {@link drawnGeometryVariants} lists, a row with no
 * mesh by an unbound name, and the default primitive when it lists none.
 */
export function toArtifactGeometrySource(source: GeometrySource): FXGeometrySource {
  switch (source.kind) {
    case "primitive":
      return { type: "primitive", primitive: source.primitive };
    case "custom":
      return { type: "custom", external: source.meshAssetName };
    case "variants": {
      const drawn = drawnGeometryVariants(source);
      return drawn.length === 0
        ? { type: "primitive", primitive: DEFAULT_GEOMETRY }
        : {
            type: "variants",
            externals: drawn.map((variant) => variant.mesh),
            acquire: fxAcquireVariantGeometry,
          };
    }
  }
}

/** The mesh assets `geometry` draws, each once, in order. */
export function artifactMeshNames(geometry: FXGeometrySource): string[] {
  switch (geometry.type) {
    case "primitive":
      return [];
    case "custom":
      return [geometry.external];
    case "variants":
      return [...new Set(geometry.externals.filter((name) => name !== ""))];
  }
}

/** A key of `geometry`, equal for two geometries that draw the same. */
export function artifactGeometryKey(geometry: FXGeometrySource): string {
  return JSON.stringify(geometry);
}

/** The render sink's geometry selector: a built-in primitive, variants for a particle emitter,
 *  or (appended when the content library has any) a `"mesh:<name>"` custom mesh asset - see
 *  {@link coerceGeometrySource}. */
export function geometryParam(
  meshAssetNames: readonly string[],
  withVariants: boolean,
): FXParamMeta {
  return {
    kind: "structural",
    type: "enum",
    options: [
      ...GEOMETRY_OPTIONS,
      ...(withVariants ? [VARIANTS_GEOMETRY] : []),
      ...meshAssetNames.map((name) => CUSTOM_GEOMETRY_PREFIX + name),
    ] as string[],
    default: DEFAULT_GEOMETRY,
  };
}
