/**
 * Plays a baked sprite sheet in a loop over a solid color as a particle with the sheet would: the
 * frames as the Animated Texture and Motion UV nodes give them, blended by the sheet's additivity. It
 * has a renderer of its own while something plays.
 */

import { FX_GLSL_FLIPBOOK_FRAME_ONCE, FX_GLSL_FLIPBOOK_FRAME_UV } from "sparcoon/helpers";
import {
  Color,
  type ColorSpace,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  NoColorSpace,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  SRGBColorSpace,
  type Texture,
  Vector2,
  WebGLRenderer,
} from "three";

import { FX_MOTION_PACKING } from "../engine/nodes-std/render/content";
import type { SpriteSheetOutput } from "../model/spriteSheetOutput";
import type { Rgb } from "../util/color";
import type { RgbaImage } from "../util/png";

export type SpriteSheetPart = "color" | "normals";

/** What is between two frames: nothing, the one fading into the other, or its content moving too. */
export type SpriteSheetPlayback = "frames" | "crossFade" | "motion";

const { still, reach } = FX_MOTION_PACKING;

const VERTEX_SHADER = `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER = `
uniform sampler2D sheet;
uniform sampler2D motion;
uniform vec2 grid;
uniform float frames;
uniform float ratio;
uniform bool isBlended;
uniform float strength;
uniform float additivity;
uniform bool isColor;
uniform vec3 background;
varying vec2 vUv;

${FX_GLSL_FLIPBOOK_FRAME_ONCE}
${FX_GLSL_FLIPBOOK_FRAME_UV}

void main() {
  vec3 frame = fxAnimatedFrameOnce(ratio, frames);
  vec2 uvFrame = fxFlipbookFrameUV(vUv, frame.x, grid.x, grid.y);
  vec2 uvNext = fxFlipbookFrameUV(vUv, frame.y, grid.x, grid.y);
  float factor = isBlended ? frame.z : 0.0;
  vec2 way = (texture2D(motion, uvFrame).xy * 255.0 - ${still.toFixed(1)}) * (strength / ${reach.toFixed(1)});
  vec4 texel = mix(
    texture2D(sheet, uvFrame - way * factor),
    texture2D(sheet, uvNext + way * (1.0 - factor)),
    factor
  );
  vec3 light = isColor ? linearToOutputTexel(texel).rgb : texel.rgb;
  gl_FragColor = vec4(background * (1.0 - texel.a * (1.0 - additivity)) + light * texel.a, 1.0);
}
`;

interface View {
  readonly renderer: WebGLRenderer;
  readonly material: ShaderMaterial;
  readonly mesh: Mesh<PlaneGeometry, ShaderMaterial>;
  /** The images on the GPU, by the image each was made of. */
  readonly textures: Map<RgbaImage, DataTexture>;
}

export class SpriteSheetPlayer {
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera();
  private readonly uniforms = {
    sheet: { value: undefined as Texture | undefined },
    motion: { value: undefined as Texture | undefined },
    /** The columns and the rows. */
    grid: { value: new Vector2() },
    frames: { value: 1 },
    /** The share of the sheet played. */
    ratio: { value: 0 },
    isBlended: { value: false },
    /** The longest way of the motion, as a share of the sheet's side. */
    strength: { value: 0 },
    additivity: { value: 0 },
    isColor: { value: true },
    background: { value: new Color() },
  };
  private view: View | undefined = undefined;
  private sheet: SpriteSheetOutput | undefined = undefined;
  private part: SpriteSheetPart = "color";
  private playback: SpriteSheetPlayback = "frames";
  private frameHandle: number | undefined = undefined;
  private started = 0;

  /** @param host The element the frames fill at the largest size that fits. */
  constructor(private readonly host: HTMLElement) {}

  /** Plays `sheet`, going on from where another one is, or stops with nothing to play. */
  public show(sheet: SpriteSheetOutput | undefined): void {
    if (sheet === this.sheet) {
      return;
    }
    const isPlaying = this.sheet !== undefined;
    this.sheet = sheet;
    if (sheet === undefined) {
      this.release();
      return;
    }
    this.dropTexturesBut(sheet);
    if (!isPlaying) {
      this.started = performance.now();
      this.tick();
    }
  }

  /** Changes the color behind the frames, sRGB in `0..1`. */
  public setBackground([red, green, blue]: Rgb): void {
    /* The frames are blended over it as they are on the screen, not in linear light. */
    this.uniforms.background.value.setRGB(red, green, blue);
  }

  /** Changes which image of the sheet is played. One the sheet has not got plays as nothing. */
  public setPart(part: SpriteSheetPart): void {
    this.part = part;
  }

  public setPlayback(playback: SpriteSheetPlayback): void {
    this.playback = playback;
  }

  private readonly tick = (): void => {
    if (this.sheet !== undefined) {
      this.draw(this.sheet);
      this.frameHandle = requestAnimationFrame(this.tick);
    }
  };

  private draw(sheet: SpriteSheetOutput): void {
    const isColor = this.part === "color";
    const image = sheet[this.part];
    const { columns, rows, frames, duration } = sheet.settings;
    const view = (this.view ??= this.createView());
    if (image === undefined || !this.fitCanvas(view.renderer, rows / columns)) {
      return;
    }
    const { playedMotion: motion } = sheet;
    const { uniforms } = this;
    uniforms.sheet.value = textureOf(view, image, isColor ? SRGBColorSpace : NoColorSpace);
    uniforms.motion.value = motion && textureOf(view, motion.image, NoColorSpace);
    uniforms.grid.value.set(columns, rows);
    uniforms.frames.value = frames;
    uniforms.ratio.value = ((performance.now() - this.started) / 1000 / duration) % 1;
    uniforms.isBlended.value = this.playback !== "frames";
    uniforms.strength.value = this.playback === "motion" ? (motion?.strength ?? 0) / 100 : 0;
    uniforms.additivity.value = isColor ? sheet.additivity : 0;
    uniforms.isColor.value = isColor;
    view.renderer.render(this.scene, this.camera);
  }

  /** Gives the canvas the pixels of the largest cell that fits the host, `aspect` its width over its
   *  height. Returns whether there are any. */
  private fitCanvas(renderer: WebGLRenderer, aspect: number): boolean {
    const { clientWidth, clientHeight } = this.host;
    const fitted = Math.min(clientWidth, clientHeight * aspect) * window.devicePixelRatio;
    const width = Math.floor(fitted);
    const height = Math.floor(fitted / aspect);
    if (width < 1 || height < 1) {
      return false;
    }
    const { domElement } = renderer;
    if (domElement.width !== width || domElement.height !== height) {
      renderer.setSize(width, height, false);
    }
    return true;
  }

  private createView(): View {
    const renderer = new WebGLRenderer({ depth: false });
    renderer.domElement.className = "baker__player";
    this.host.append(renderer.domElement);
    const material = new ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      depthTest: false,
      depthWrite: false,
    });
    const mesh = new Mesh(new PlaneGeometry(2, 2), material);
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    return { renderer, material, mesh, textures: new Map() };
  }

  private dropTexturesBut({ color, normals, playedMotion }: SpriteSheetOutput): void {
    for (const [image, texture] of this.view?.textures ?? []) {
      if (image !== color && image !== normals && image !== playedMotion?.image) {
        texture.dispose();
        this.view?.textures.delete(image);
      }
    }
  }

  /** Releases the WebGL context. A page can hold only a few, so it does not wait for the garbage
   *  collection. */
  private release(): void {
    if (this.frameHandle !== undefined) {
      cancelAnimationFrame(this.frameHandle);
      this.frameHandle = undefined;
    }
    if (this.view !== undefined) {
      const { renderer, material, mesh, textures } = this.view;
      textures.forEach((texture) => texture.dispose());
      mesh.removeFromParent();
      mesh.geometry.dispose();
      material.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
      this.view = undefined;
    }
  }
}

/** The texture of `image` in `view`, made on the first call. */
function textureOf({ textures }: View, image: RgbaImage, colorSpace: ColorSpace): DataTexture {
  const made = textures.get(image);
  if (made !== undefined) {
    return made;
  }
  const texture = new DataTexture(image.pixels, image.width, image.height);
  texture.colorSpace = colorSpace;
  texture.flipY = true;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  textures.set(image, texture);
  return texture;
}
