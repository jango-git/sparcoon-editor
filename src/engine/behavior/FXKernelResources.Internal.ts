import type { FXAttributeDecl, FXKernelResourceNames, FXKernelSurface } from "sparcoon";
import { fxSurfaceInputNames } from "sparcoon";
import { packingOrder, vertexTexels } from "sparcoon/editor";

import type { FXExpr } from "../core/ir/FXExpr";
import { add, lit, mul, ref } from "../core/ir/FXExprBuilder";
import { FX_SURFACE_READERS } from "../core/ir/FXSurfaceReaders";
import { childrenOf, rewrite } from "../core/ir/visit.Internal";
import { FX_ASSET_KINDS, type FXAssetKind, mapAssetKinds } from "../core/nodes/FXAssetKind";
import { FX_VALUE_TYPES } from "../core/socket/FXValueType";
import type { FXKernelUniform } from "./FXKernelUniformsStandard.Internal";

/**
 * The resources the nodes of a kernel ask for, both its phases' together: each named once, by
 * `declare`, however many nodes and phases read it.
 */
export class FXKernelResources {
  private readonly names = new Map<FXAssetKind, Map<string, string>>();

  /** The asset `name` of `kind` as the sampler value it is read through. */
  public asset(kind: FXAssetKind, name: string, declare: () => string): FXExpr {
    let names = this.names.get(kind);
    if (names === undefined) {
      names = new Map();
      this.names.set(kind, names);
    }
    let read = names.get(name);
    if (read === undefined) {
      read = declare();
      names.set(name, read);
    }
    return ref("binding", read, FX_ASSET_KINDS[kind].sampler);
  }

  /** What `code`, the live code of every phase, reads of them. */
  public readBy(code: readonly FXExpr[]): FXKernelResourceReads {
    const assets = [...this.names].flatMap(([kind, names]) =>
      [...names].map(([name, table]) => ({ kind, name, table })),
    );
    return new FXKernelResourceReads(assets, code);
  }
}

interface FXNamedAsset {
  readonly kind: FXAssetKind;
  readonly name: string;
  /** The name it is read under. */
  readonly table: string;
}

/** Where a vertex table holds an attribute: `texel` of the vertex's `stride` ones, from its
 *  `component` on. */
interface FXVertexPlace {
  readonly stride: number;
  readonly texel: number;
  readonly component: number;
}

/** What a kernel's code reads of its resources: which of them, and which vertex attributes of each
 *  surface, from which the layout of its vertex table follows. */
export class FXKernelResourceReads {
  /** Both phases' together, as the artifact names them. */
  public readonly fields: FXKernelResourceNames;
  /** The place of each attribute, by surface table and attribute name. */
  private readonly places = new Map<string, ReadonlyMap<string, FXVertexPlace>>();

  constructor(
    private readonly assets: readonly FXNamedAsset[],
    code: readonly FXExpr[],
  ) {
    const calls = callsOnResources(code);
    const surfaces: Record<string, FXKernelSurface> = {};
    const volumes: Record<string, string> = {};
    for (const { kind, name, table } of assets) {
      const read = calls.get(table);
      if (read === undefined) {
        continue;
      }
      const { surface } = FX_ASSET_KINDS[kind];
      if (surface === undefined) {
        volumes[table] = name;
        continue;
      }
      const attributes = attributesReadBy(read);
      surfaces[table] = {
        mesh: name,
        ...surface,
        ...(read.has(FX_SURFACE_READERS.previousEntry) ? { moving: true } : {}),
        attributes,
      };
      this.places.set(table, placesOf(attributes));
    }
    this.fields = {
      ...(Object.keys(surfaces).length === 0 ? {} : { surfaces }),
      ...(Object.keys(volumes).length === 0 ? {} : { volumes }),
    };
  }

  /** What `code`, the live code of one phase, reads the resources through: their tables and the
   *  inputs beside each. */
  public inputsOf(code: readonly FXExpr[]): readonly FXKernelUniform[] {
    const calls = callsOnResources(code);
    const inputs: FXKernelUniform[] = [];
    for (const { kind, table } of this.assets) {
      const read = calls.get(table);
      if (read !== undefined) {
        const spec = FX_ASSET_KINDS[kind];
        inputs.push(
          { name: table, glslTypeName: spec.sampler.glslTypeName },
          ...spec
            .inputs(table)
            .filter(({ readBy }) => readBy.some((reader) => read.has(reader)))
            .map(({ name, glslTypeName, length }) => ({
              name,
              glslTypeName,
              ...(length === undefined ? {} : { length }),
            })),
        );
      }
    }
    return inputs;
  }

  /**
   * `expr` with every read of a vertex attribute replaced by what `take` makes of the fetch of the
   * texel holding it - of the texel's `components` from `component` on.
   */
  public withFetches(
    expr: FXExpr,
    take: (fetch: FXVertexFetch, component: number, components: number) => FXExpr,
  ): FXExpr {
    return rewrite(expr, (candidate) => {
      if (candidate.kind !== "call" || candidate.fn !== FX_SURFACE_READERS.vertex) {
        return undefined;
      }
      const { table, vertex, attribute, component } = vertexReadOf(candidate);
      const place = this.places.get(table)?.get(attribute);
      if (place === undefined) {
        throw new Error(`FXKernelResourceReads: "${attribute}" of "${table}" was not read`);
      }
      const first = place.stride === 1 ? vertex : mul(vertex, lit(place.stride));
      return take(
        {
          table: ref("binding", fxSurfaceInputNames(table).vertices, FX_VALUE_TYPES.sampler2D),
          texel: place.texel === 0 ? first : add(first, lit(place.texel)),
        },
        place.component + component,
        candidate.type.components,
      );
    });
  }
}

/** The arguments of the `meshFetch` of a texel of a vertex table. */
export interface FXVertexFetch {
  readonly table: FXExpr;
  readonly texel: FXExpr;
}

type FXCallExpr = Extract<FXExpr, { kind: "call" }>;

/** The calls `code` makes on each resource, whose sampler value is their first argument, by the
 *  name it is read under and by function. */
function callsOnResources(
  code: readonly FXExpr[],
): ReadonlyMap<string, ReadonlyMap<string, readonly FXCallExpr[]>> {
  const calls = new Map<string, Map<string, FXCallExpr[]>>();
  const visit = (expr: FXExpr): void => {
    const [first] = expr.kind === "call" ? expr.args : [];
    if (expr.kind === "call" && first?.kind === "ref" && first.ref === "binding") {
      let byFunction = calls.get(first.name);
      if (byFunction === undefined) {
        byFunction = new Map();
        calls.set(first.name, byFunction);
      }
      const known = byFunction.get(expr.fn);
      if (known === undefined) {
        byFunction.set(expr.fn, [expr]);
      } else {
        known.push(expr);
      }
    }
    for (const child of childrenOf(expr)) {
      visit(child);
    }
  };
  for (const expr of code) {
    visit(expr);
  }
  return calls;
}

/** A read of the attribute `attribute` of the vertex `vertex` of the surface `table`: the whole
 *  value, or in scalarized code its `component`. */
function vertexReadOf({ args }: FXCallExpr): {
  readonly table: string;
  readonly vertex: FXExpr;
  readonly attribute: string;
  /** How many components the attribute is read as. */
  readonly width: number;
  readonly component: number;
} {
  const [table, vertex, attribute, component] = args;
  if (table?.kind !== "ref" || vertex === undefined || attribute?.kind !== "ref") {
    throw new Error(`FXKernelResourceReads: malformed call of ${FX_SURFACE_READERS.vertex}`);
  }
  return {
    table: table.name,
    vertex,
    attribute: attribute.name,
    width: attribute.type.components,
    component: component?.kind === "lit" ? (component.values[0] ?? 0) : 0,
  };
}

/** The attributes the `calls` on a surface read, each as wide as its widest read, in the order its
 *  vertex table holds them. */
function attributesReadBy(calls: ReadonlyMap<string, readonly FXCallExpr[]>): FXAttributeDecl[] {
  const widths = new Map<string, number>();
  for (const call of calls.get(FX_SURFACE_READERS.vertex) ?? []) {
    const { attribute, width } = vertexReadOf(call);
    widths.set(attribute, Math.max(widths.get(attribute) ?? 0, width));
  }
  return packingOrder(
    [...widths].map(([name, width]) => ({
      name,
      components: width as FXAttributeDecl["components"],
    })),
  );
}

function placesOf(attributes: readonly FXAttributeDecl[]): ReadonlyMap<string, FXVertexPlace> {
  const texels = vertexTexels(attributes);
  return new Map(
    texels.flatMap((members, texel) =>
      members.map(
        ({ name, componentOffset }) =>
          [name, { stride: texels.length, texel, component: componentOffset }] as const,
      ),
    ),
  );
}

/** The assets `fields` name, by kind - each named once, in name order. */
export function assetNamesOf(
  fields: FXKernelResourceNames,
): Readonly<Record<FXAssetKind, readonly string[]>> {
  return mapAssetKinds((kind) => {
    const { surface } = FX_ASSET_KINDS[kind];
    const names =
      surface === undefined
        ? Object.values(fields.volumes ?? {})
        : Object.values(fields.surfaces ?? {})
            .filter(({ pose }) => pose === surface.pose)
            .map(({ mesh }) => mesh);
    return [...new Set(names)].sort();
  });
}
