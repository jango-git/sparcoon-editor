/** The functions a kernel reads a mesh surface through, each called on the surface's table. */
export const FX_SURFACE_READERS = {
  /** An attribute of a vertex. */
  vertex: "vertexAttribute",
  /** An entry of the pose of the surface's object. */
  entry: "objectEntry",
  /** An entry only the velocity of the surface's points needs: the runtime keeps the previous pose
   *  of a surface read through it. */
  previousEntry: "previousObjectEntry",
  /** A column of a bone matrix, of the current pose or of the previous one. */
  bone: "boneFetch",
  previousBone: "previousBoneFetch",
} as const;
