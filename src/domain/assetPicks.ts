/**
 * The node parameters that pick assets of the content library, one by name or a list of them, and
 * the names a value of each picks.
 */

import { assetParamsOf, type FXAssetKind } from "../engine/core/nodes/FXAssetKind";
import type { FXCustomParamMeta } from "../engine/core/nodes/FXSocketSpec";
import { isGeometryVariant } from "./geometrySource";

/** One parameter picking assets of `kind`: a name, or (`list`) the surface sink's variants. */
export interface AssetPick {
  readonly key: string;
  readonly kind: FXAssetKind;
  readonly list: boolean;
}

/** The parameters of a node of `metadata` that pick assets, in declaration order. */
export function assetPicksOf(
  metadata: { readonly customParams?: readonly FXCustomParamMeta[] } | undefined,
): AssetPick[] {
  const named = new Map(assetParamsOf(metadata).map((parameter) => [parameter.key, parameter]));
  return (metadata?.customParams ?? []).flatMap((parameter): AssetPick[] => {
    if (parameter.kind === "mesh-variants") {
      return [{ key: parameter.key, kind: "mesh", list: true }];
    }
    const single = named.get(parameter.key);
    return single === undefined ? [] : [{ ...single, list: false }];
  });
}

/** The asset names `value` of `pick` names, none for an empty one, `undefined` when it is not a
 *  value of that parameter. */
export function pickedAssetNames(pick: AssetPick, value: unknown): string[] | undefined {
  if (pick.list) {
    return Array.isArray(value) && value.every(isGeometryVariant)
      ? value.map((variant) => variant.mesh).filter((name) => name !== "")
      : undefined;
  }
  if (typeof value !== "string") {
    return undefined;
  }
  return value === "" ? [] : [value];
}
