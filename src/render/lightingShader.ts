/**
 * The fragment shaders of an effect split into its color without light and its normals, for a
 * material that lights them later. A lit effect calls one of the runtime's lighting functions with
 * both. Here the function hands them over instead of lighting.
 */

import { FX_LIGHTING_INTRINSIC } from "sparcoon/editor";

import { atMainEnd, mainStart } from "./fragmentMain";

export type LightingPart =
  /** The color handed to the lighting, with what the graph adds on top of the lit one. */
  | "color"
  /** The normal handed to the lighting, relative to the camera: right, up and toward it, `0..1`. */
  | "normals";

/** The normal of the last lighting call, toward the camera where there is none. */
const NORMAL_DECLARATION = "vec3 fxHandedNormal = vec3( 0.0, 0.0, 1.0 );";
/** Weighted by the opacity, so overlapping layers average by how much each is seen. */
const NORMAL_WRITE =
  "gl_FragColor = vec4( ( fxHandedNormal * 0.5 + 0.5 ) * diffuseColor.a, diffuseColor.a );";
/** The head of a lighting function, and its first lines, which turn the normal to the camera. */
const LIGHTING_FUNCTION = new RegExp(
  `(mediump vec4 (?:${Object.values(FX_LIGHTING_INTRINSIC).join("|")})\\([^)]*\\) \\{\\n)(.*\\n\\s*mediump vec3 normal = .*;\\n)`,
  "g",
);

/** `fragmentShader` writing `part`, or `undefined` when it already does or cannot be made to. */
export function lightingPartShader(fragmentShader: string, part: LightingPart): string | undefined {
  const lighting = fragmentShader.search(LIGHTING_FUNCTION);
  if (part === "color") {
    return lighting < 0
      ? undefined
      : fragmentShader.replace(LIGHTING_FUNCTION, "$1  return diffuseColor;\n$2");
  }
  const first = lighting < 0 ? mainStart(fragmentShader) : lighting;
  if (first === undefined) {
    return undefined;
  }
  const handing = fragmentShader
    .slice(first)
    .replace(LIGHTING_FUNCTION, "$1$2  fxHandedNormal = normal;\n  return diffuseColor;\n");
  return atMainEnd(
    `${fragmentShader.slice(0, first)}${NORMAL_DECLARATION}\n${handing}`,
    NORMAL_WRITE,
  );
}
