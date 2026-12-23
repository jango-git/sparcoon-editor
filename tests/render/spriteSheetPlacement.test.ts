import { PerspectiveCamera, Vector3 } from "three";
import { describe, expect, it } from "vitest";

import { spriteSheetPlacement } from "../../src/render/spriteSheetPlacement";

/** A camera 10 units in front of the origin that sees 10 units of height there. */
function camera(): PerspectiveCamera {
  const shot = new PerspectiveCamera((Math.atan(0.5) * 360) / Math.PI, 1);
  shot.position.set(0, 0, 10);
  shot.lookAt(new Vector3(0, 0, 0));
  return shot;
}

describe("sprite sheet placement", () => {
  it("measures the crop on the plane through the origin", () => {
    const crop = { left: 60, top: 20, width: 20, height: 40 };
    const placement = spriteSheetPlacement(camera(), crop, 100, 100, new Vector3());
    expect(placement?.planeSize).toEqual([expect.closeTo(2), expect.closeTo(4)]);
    expect(placement?.offset).toEqual([expect.closeTo(2), expect.closeTo(1), expect.closeTo(0)]);
  });

  it("gives none when the origin is behind the camera", () => {
    const crop = { left: 0, top: 0, width: 10, height: 10 };
    expect(spriteSheetPlacement(camera(), crop, 100, 100, new Vector3(0, 0, 20))).toBeUndefined();
  });
});
