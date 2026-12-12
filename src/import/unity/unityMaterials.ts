/**
 * Reads what a particle is drawn with from a Unity material: its main texture with its tiling and
 * offset, its blend and its tint. Built-in particle shaders are known by ID, the Standard and
 * render pipeline particle shaders by their blend settings. Any other shader keeps only its
 * texture and an alpha blend.
 */

import type { BlendMode, ParticleMaterial } from "../particleModel";
import { colorOf, guidOf, mapOf, numberOf, textOf, type UnityReference } from "./unityValues";
import { isYamlMap, parseUnityYaml, type YamlValue } from "./unityYaml";

/** The GUID of Unity's built-in resources, the shaders of which are told apart by file ID. */
const BUILT_IN_GUID = "0000000000000000f000000000000000";

/** The legacy built-in particle shaders: their blend, and whether they double the tint. */
const BUILT_IN_SHADERS: Readonly<Record<string, { blend: BlendMode; doubleTint: boolean }>> = {
  "200": { blend: "additive", doubleTint: true },
  "201": { blend: "additive", doubleTint: true },
  "202": { blend: "additive", doubleTint: false },
  "203": { blend: "alpha", doubleTint: true },
  "205": { blend: "multiply", doubleTint: false },
  "206": { blend: "multiply", doubleTint: false },
  "207": { blend: "premultiplied", doubleTint: false },
  "208": { blend: "alpha", doubleTint: false },
  "209": { blend: "alpha", doubleTint: true },
  "10720": { blend: "additive", doubleTint: false },
  "10721": { blend: "alpha", doubleTint: false },
  "10722": { blend: "alpha", doubleTint: false },
  "10723": { blend: "multiply", doubleTint: false },
};

/** The Standard shaders, particle ones too, which blend as their `_SrcBlend` and `_DstBlend` say. */
const STANDARD_SHADERS = new Set(["45", "46", "210", "211"]);

const TEXTURE_PROPERTIES = ["_MainTex", "_BaseMap", "_BaseColorMap", "_UnlitColorMap"];
const TINT_PROPERTIES = ["_TintColor", "_BaseColor", "_UnlitColor", "_Color"];

/** Blend factors as Unity numbers them. */
const ONE = 1;
const ZERO = 0;
const DST_COLOR = 2;
const ONE_MINUS_SRC_ALPHA = 10;

/** Unity's own particle materials, by file ID: a soft round particle, alpha blended. */
const BUILT_IN_PARTICLE_MATERIALS: Readonly<Record<string, string>> = {
  "10301": "Default-Particle",
  "10308": "Default-ParticleSystem",
};

/** The material of a reference to one of Unity's own particle materials, `undefined` otherwise. */
export function builtInMaterial(reference: UnityReference): ParticleMaterial | undefined {
  const name =
    reference.guid === BUILT_IN_GUID ? BUILT_IN_PARTICLE_MATERIALS[reference.fileId] : undefined;
  return name === undefined
    ? undefined
    : {
        name,
        texturePath: undefined,
        textureScale: [1, 1],
        textureOffset: [0, 0],
        blend: "alpha",
        tint: [1, 1, 1, 1],
        customShader: undefined,
      };
}

/** Finds an asset of the project by GUID: its path and, for a text asset, its text. */
export type GuidLookup = (
  guid: string,
) => { readonly path: string; readonly text: () => string } | undefined;

/** The material of the `.mat` file `text`, its texture named by its path in the project. */
export function readUnityMaterial(text: string, lookup: GuidLookup): ParticleMaterial | undefined {
  const material = parseUnityYaml(text).find((object) => object.type === "Material");
  if (material === undefined) {
    return undefined;
  }
  const fields = material.fields;
  const shader = mapOf(fields["m_Shader"]);
  const shaderGuid = textOf(shader["guid"]) ?? "";
  const shaderFileId = textOf(shader["fileID"]) ?? "";
  const properties = mapOf(fields["m_SavedProperties"]);
  const floats = namedEntries(properties["m_Floats"]);
  const colors = namedEntries(properties["m_Colors"]);
  const textures = namedEntries(properties["m_TexEnvs"]);
  const builtIn = shaderGuid === BUILT_IN_GUID ? BUILT_IN_SHADERS[shaderFileId] : undefined;
  const texture = TEXTURE_PROPERTIES.map((key) => mapOf(textures.get(key))).find(
    (entry) => guidOf(entry["m_Texture"]) !== undefined,
  );
  const textureGuid = texture === undefined ? undefined : guidOf(texture["m_Texture"]);
  const scale = mapOf(texture?.["m_Scale"]);
  const offset = mapOf(texture?.["m_Offset"]);
  const tintKey = TINT_PROPERTIES.find((key) => colors.has(key));
  const tint = tintKey === undefined ? ([1, 1, 1, 1] as const) : colorOf(colors.get(tintKey));
  const doubled = builtIn?.doubleTint === true && tintKey === "_TintColor";
  const standard =
    (shaderGuid === BUILT_IN_GUID && STANDARD_SHADERS.has(shaderFileId)) || floats.has("_Surface");
  const known = builtIn !== undefined || standard;
  return {
    name: textOf(fields["m_Name"]) ?? "Material",
    texturePath: textureGuid === undefined ? undefined : lookup(textureGuid)?.path,
    textureScale: [numberOf(scale["x"]) ?? 1, numberOf(scale["y"]) ?? 1],
    textureOffset: [numberOf(offset["x"]) ?? 0, numberOf(offset["y"]) ?? 0],
    blend: builtIn?.blend ?? blendOf(floats, standard),
    tint: doubled ? [tint[0] * 2, tint[1] * 2, tint[2] * 2, tint[3] * 2] : tint,
    customShader: known
      ? undefined
      : (shaderName(lookup(shaderGuid)?.text) ?? `${shaderGuid}:${shaderFileId}`),
  };
}

/**
 * The blend a material sets in its floats. A Standard or render pipeline particle shader multiplies
 * its color by its alpha itself in the Premultiply mode, so that mode blends its texture as alpha
 * blending does.
 */
function blendOf(floats: ReadonlyMap<string, YamlValue>, standard: boolean): BlendMode {
  const surface = numberOf(floats.get("_Surface"));
  if (surface !== undefined) {
    if (surface === 0) {
      return "opaque";
    }
    const blend = numberOf(floats.get("_Blend")) ?? 0;
    return (["alpha", "alpha", "additive", "multiply"] as const)[blend] ?? "alpha";
  }
  const source = numberOf(floats.get("_SrcBlend"));
  const destination = numberOf(floats.get("_DstBlend"));
  if (source === undefined || destination === undefined) {
    return "alpha";
  }
  if (destination === ONE) {
    return "additive";
  }
  if (source === DST_COLOR || (source === ZERO && destination !== ONE_MINUS_SRC_ALPHA)) {
    return "multiply";
  }
  if (source === ONE && destination === ONE_MINUS_SRC_ALPHA) {
    return standard ? "alpha" : "premultiplied";
  }
  if (source === ONE && destination === ZERO) {
    return "opaque";
  }
  return "alpha";
}

/** The name a `.shader` file declares, `Shader "Name" { ... }`. */
function shaderName(text: (() => string) | undefined): string | undefined {
  if (text === undefined) {
    return undefined;
  }
  return /Shader\s+"([^"]+)"/.exec(text())?.[1];
}

/**
 * A material property list by name, in both layouts Unity writes: `- _Name: value` and the older
 * `- first: {name: _Name}` with `second: value`.
 */
function namedEntries(value: YamlValue | undefined): Map<string, YamlValue> {
  const entries = new Map<string, YamlValue>();
  if (!Array.isArray(value)) {
    return entries;
  }
  for (const item of value as readonly YamlValue[]) {
    if (!isYamlMap(item)) {
      continue;
    }
    const first = item["first"];
    if (isYamlMap(first)) {
      const name = textOf(first["name"]);
      const second = item["second"];
      if (name !== undefined && second !== undefined) {
        entries.set(name, second);
      }
      continue;
    }
    for (const [name, entry] of Object.entries(item)) {
      entries.set(name, entry);
    }
  }
  return entries;
}
