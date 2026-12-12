/**
 * Reads what a particle is drawn with from a Cocos Creator material: its main texture with its
 * tiling and offset, its blend and its tint. A material's effect and technique decide its blend:
 * the built-in particle effects are known by UUID, and an effect of the project by the names of
 * its techniques, read as the built-in ones of the same name.
 */

import { isRecord } from "../../util/guards";
import type { BlendMode, Color, ParticleMaterial } from "../particleModel";
import { type AssetLookup, baseName } from "../projectFiles";
import { CocosObjects, numberOf, textOf, uuidOf } from "./cocosJson";
import { colorOf } from "./cocosValues";

/** The built-in particle effects by UUID: the CPU and GPU particle effects, and the trail one. */
const BUILT_IN_EFFECTS: Readonly<Record<string, "particle" | "trail">> = {
  "d1346436-ac96-4271-b863-1f4fdead95b0": "particle",
  "971bdb23-3ff6-43eb-b422-1c30165a3663": "particle",
  "17debcc3-0a6b-4b8a-b00b-dc58b885581e": "trail",
};

/** The techniques of every built-in particle effect, in order. */
const BUILT_IN_TECHNIQUES = [
  "add",
  "alpha-blend",
  "add-multiply",
  "add-smooth",
  "premultiply-blend",
];

/**
 * How each built-in technique blends in the particle effects and in the trail one, and whether it
 * doubles its tint color, which makes the default tint of half gray draw the colors as they are.
 */
const TECHNIQUES: Readonly<
  Record<string, { particle: BlendMode; trail: BlendMode; doublesTint: boolean }>
> = {
  add: { particle: "additive", trail: "additive", doublesTint: true },
  "alpha-blend": { particle: "alpha", trail: "premultiplied", doublesTint: true },
  "add-multiply": { particle: "multiply", trail: "multiply", doublesTint: true },
  "add-smooth": { particle: "additive", trail: "alpha", doublesTint: false },
  "premultiply-blend": { particle: "alpha", trail: "premultiplied", doublesTint: false },
};

/**
 * Cocos Creator's own particle materials, by UUID, which no project holds: additive, drawn with a
 * soft round particle or with none.
 */
const BUILT_IN_MATERIALS: Readonly<Record<string, string>> = {
  "ea7478b0-408d-4052-b703-f0d2355e095f": "particle-add",
  "c0143906-9aed-447e-9436-2ae8512d1b6e": "default-particle-material",
  "081cab31-dccd-428e-8652-f2404cc81c47": "default-trail-material",
  "14da1725-c4c2-42b4-ab08-ee0aeb6898b3": "default-particle-gpu-material",
};

/** The material of a reference to one of Cocos Creator's own materials, `undefined` otherwise. */
export function builtInMaterial(uuid: string): ParticleMaterial | undefined {
  const name = BUILT_IN_MATERIALS[uuid.toLowerCase()];
  return name === undefined ? undefined : additiveMaterial(name, undefined);
}

/**
 * The material a system without one draws with: Cocos Creator's default additive material, with
 * the texture its renderer names, at `texturePath`.
 */
export function defaultMaterial(texturePath: string | undefined): ParticleMaterial {
  return additiveMaterial("default-particle-material", texturePath);
}

/** The material the trails of a system without a trail material draw with. */
export function defaultTrailMaterial(): ParticleMaterial {
  return additiveMaterial("default-trail-material", undefined);
}

function additiveMaterial(name: string, texturePath: string | undefined): ParticleMaterial {
  return {
    name,
    texturePath,
    textureScale: [1, 1],
    textureOffset: [0, 0],
    blend: "additive",
    tint: [1, 1, 1, 1],
    customShader: undefined,
  };
}

/**
 * The material of the `.mtl` file `text` at `path`, its texture named by its path in the project.
 * `undefined` for a file that is not a material. Cocos runs V down the image, so its tiling's
 * offset is turned over.
 */
export function readCocosMaterial(
  text: string,
  path: string,
  lookup: AssetLookup,
): ParticleMaterial | undefined {
  const material = CocosObjects.parse(text)?.at(0);
  if (material?.["__type__"] !== "cc.Material") {
    return undefined;
  }
  const effect = (uuidOf(material["_effectAsset"]) ?? "").toLowerCase();
  const builtIn = BUILT_IN_EFFECTS[effect];
  const effectAsset = builtIn === undefined ? lookup(effect) : undefined;
  const names = builtIn === undefined ? techniqueNames(effectAsset?.text()) : BUILT_IN_TECHNIQUES;
  const technique = TECHNIQUES[names[numberOf(material["_techIdx"]) ?? 0] ?? ""];
  const passes = material["_props"];
  const firstPass = Array.isArray(passes) ? passes[0] : undefined;
  const properties = isRecord(firstPass) ? firstPass : {};
  const textureUuid = uuidOf(properties["mainTexture"]);
  const tiling = isRecord(properties["mainTiling_Offset"]) ? properties["mainTiling_Offset"] : {};
  const scaleY = numberOf(tiling["y"]) ?? 1;
  let customShader: string | undefined;
  if (builtIn === undefined) {
    customShader = effectAsset === undefined ? effect : baseName(effectAsset.path);
  }
  return {
    name: textOf(material["_name"]) ?? baseName(path),
    texturePath: textureUuid === undefined ? undefined : lookup(textureUuid)?.path,
    textureScale: [numberOf(tiling["x"]) ?? 1, scaleY],
    textureOffset: [numberOf(tiling["z"]) ?? 0, 1 - scaleY - (numberOf(tiling["w"]) ?? 0)],
    blend: technique === undefined ? "alpha" : technique[builtIn ?? "particle"],
    tint: tintOf(properties["tintColor"], technique?.doublesTint ?? false),
    customShader,
  };
}

/**
 * The tint of a technique that doubles its tint color, which is half gray when unset. Other
 * techniques have no tint.
 */
function tintOf(value: unknown, doubles: boolean): Color {
  if (!doubles || value === undefined) {
    return [1, 1, 1, 1];
  }
  const color = colorOf(value);
  return [color[0] * 2, color[1] * 2, color[2] * 2, color[3] * 2];
}

/** The names of the techniques the `.effect` file `text` declares, in order. */
function techniqueNames(text: string | undefined): string[] {
  const header = /CCEffect\s*%\{([\s\S]*?)\}%/.exec(text ?? "")?.[1] ?? "";
  return [...header.matchAll(/^\s*-\s*name:\s*([\w-]+)/gm)].map((match) => match[1] ?? "");
}
