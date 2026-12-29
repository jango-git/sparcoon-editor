# <img src="assets/logo.svg" width="30" height="30" alt="" align="top" /> Sparcoon Editor

A browser-based node editor for three.js particle effects. The result is a TypeScript module played
by the [`sparcoon`](https://github.com/jango-git/sparcoon) runtime.

**[Open the editor](https://jango-git.github.io/sparcoon-editor/)** -
**[Examples](https://jango-git.github.io/sparcoon/)** -
[Runtime](https://github.com/jango-git/sparcoon) -
[npm](https://www.npmjs.com/package/sparcoon)

<table>
  <tr>
    <td align="center"><img src="assets/gallery/campfire.webp" width="400" alt="Campfire" /><br /><b>Campfire</b><br /><sub>flipbook, Half-Lit, SDF collision</sub></td>
    <td align="center"><img src="assets/gallery/lightning-crack.webp" width="400" alt="Lightning Crack" /><br /><b>Lightning Crack</b><br /><sub>mesh particles, shadows, soft particles</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="assets/gallery/portal.webp" width="400" alt="Portal" /><br /><b>Portal</b><br /><sub>vortex, soft particles</sub></td>
    <td align="center"><img src="assets/gallery/shield.webp" width="400" alt="Energy Shield" /><br /><b>Energy Shield</b><br /><sub>sphere collision, death reactions, trails</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="assets/gallery/fireworks.webp" width="400" alt="Fireworks" /><br /><b>Fireworks</b><br /><sub>chained reactions, inherited color, trails</sub></td>
    <td align="center"><img src="assets/gallery/destruction.webp" width="400" alt="Destruction" /><br /><b>Destruction</b><br /><sub>mesh particles, shadows, lighting, collisions</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="assets/gallery/fireflies.webp" width="400" alt="Fireflies" /><br /><b>Fireflies</b><br /><sub>spawn on a mesh, curl noise, SDF avoidance</sub></td>
    <td align="center"><img src="assets/gallery/sparks.webp" width="400" alt="Sparks" /><br /><b>Sparks</b><br /><sub>GPU simulation, scene depth collision, shadows</sub></td>
  </tr>
  <tr>
    <td colspan="2" align="center"><img src="assets/editor.webp" width="100%" alt="The Portal preset in the editor" /><br /><b>Portal in the editor</b></td>
  </tr>
</table>

Every effect above is an editor preset. To open one, press `Ctrl+Space`, pick it on the **Content**
screen and press **Load**.

> **Pre-release.** The project and export formats still change. Projects from earlier versions open
> in the current one (see [Projects](#projects)).

## Purpose

The editor targets effects for mobile ads and playables on old devices.

Effects made with Unity's Built-in Particle System (Shuriken) or Cocos Creator's 3D particle system
can be imported, with the limits listed in
[Import from Unity and Cocos Creator](#import-from-unity-and-cocos-creator).

It is not a fit if you need a 3D scene editor, WebGPU or another engine (Babylon.js, PlayCanvas,
PixiJS).

## Quick start

1. Open the [editor](https://jango-git.github.io/sparcoon-editor/).
2. `Ctrl+Space`, the **Content** screen, the **Sparks** preset, **Load**.
3. Close the screen and press `Space`.
4. Change a node value or an event on the timeline.
5. **Content**, **Export TypeScript**.

## What an effect is made of

An effect is a root **VFX group** and the objects in it:

- **Emitter** - a particle system with a behavior graph (how particles are born and move), a render
  graph (how they look), and optional trail and ribbon graphs: a band behind every particle, and a
  band through the particles in the order they were born.
- **VFX mesh** - a single mesh with a render graph, for example a shockwave, a shield or a scene
  object.

Emitters are drawn in the order of the timeline, and a lower one is drawn over the upper ones. An
emitter dragged by its name moves up or down. This order holds between emitters that stand at the
same distance from the camera. Otherwise the nearer emitter is drawn over the farther one, and an
**Opaque** one is hidden only by what is in front of it. Meshes come after the emitters.

Every graph ends in sinks, the nodes its results flow into:

- **Spawn** - values at a particle's birth: position, velocity, lifetime, attributes, and killing
  the particle at birth, which [filters births](#filtering-births). A particle killed at birth fires
  no birth or death reactions. The emitter's capacity, GPU simulation and
  [simulation space](#simulation-space) are set here too.
- **Update** - values at every simulation step, and killing a particle, for example when it touches
  a collider.
- **Surface** - color, particle shape (billboard, primitive or mesh), blend mode, sorting and
  shadows. With Draw Particles off the particles are simulated but not drawn, for an emitter shown
  by its trail or ribbon alone.
- **Surface** of a trail graph - the band's color and width, its length and how often it records a
  point.
- **Surface** of a ribbon graph - the band's color and width, and how its UV runs along it: each
  point's age over its lifetime, or a repeat every few particles. A ribbon joins each particle to
  the one born right after it, so it follows one stream of births, as a play makes; bursts of
  several particles and reactions weave it between them, and a particle killed at birth breaks it.
  Section breaks it into separate ribbons of that many particles each, such as one per burst of
  that many. With Head on, while a play emits, the ribbon reaches on to the particle a birth would
  seed now, so it does not lag behind a moving emitter.

If a material does not fit the device limits, its graph is marked with an error for WebGL2 or a
warning for WebGL1.

## Timeline

The timeline sets everything that depends on time:

- **Burst** - a release of particles on one frame.
- **Play** - continuous emission per second or per unit the emitter travels. A play with a
  duration can have a rate curve, which multiplies the rate from its start to its end.
- Keys on the transform of any object and on graph parameters (**Timeline Value**).
- **Loop** - looping or one-shot playback.

A channel marked **Exclude from export** stays out of the export, and the game's code sets its
value.

## Reactions and inheritance

A reaction starts emission on one emitter where another emitter's particles are born, die or
raise a signal. Firework bursts, impact splashes and multi-stage chains are built this way. A
reaction is added on the emitter's timeline with **Add reaction**, and its **Event** (birth, death
or a signal) can be switched in the inspector.

- The reaction fires where the particle was at the event, one frame later.
- The source emitter simulates on the CPU.
- An emitter cannot react to itself, and reactions cannot form a cycle, whatever their events.

A signal is declared by name at the foot of the **Update** card, which gains an input of that name.
A particle raises the signal on every update where that input is above 0.5, so a collision's
contact output wired there fires a reaction at each hit. Renaming a signal renames it in the
reactions on it. A reaction on a signal its source does not raise, one not declared or with nothing
wired to its input, never fires and is reported with a warning.

The **Inherited Attribute** node hands a newborn particle an attribute of the source particle:
color, size, ID, any attribute of its emitter. At a birth the source particle holds only
what its spawn wrote, and an attribute written only in the update keeps the default with a warning.
If the particle was not born from a reaction, the node returns its default value.

## Nodes

- **Behavior:** random points in shapes and on mesh surfaces, on a mesh of the game's scene (a
  skinned one in its current pose) with the surface's velocity and the mesh's vertex attributes
  there, forces (gravity, drag, point force, vortex, turbulence), collisions (plane, box, sphere,
  cone, a surface given by a distance field), the distance and normal to a mesh from its SDF and to
  the rendered scene from its depth (Depth Sample), particle attributes.
- **Render:** textures and flipbooks, UV transforms, gradients, color correction, fresnel, dissolve,
  soft particles (Depth Fade), lighting (Lambert, Half-Lit, ambient), normal maps, particle
  orientation.
- **Shared:** math, curves, noise (value, fractal, curl, Voronoi), random numbers, the quality
  level, values given in world coordinates.

Every node shows the approximate number of operations it computes itself. A graph's sinks, Object
cost in the graph panel and Total cost in the viewport count what the graphs compile to. Work the
nodes share is counted once, so a graph can cost less than its nodes add up to. Until a graph
compiles, its sinks show a dash. The numbers are for comparing graphs, not for estimating frame
time.

## Rendering and simulation

Every graph compiles for two tiers, **Standard** (WebGL2) and **Baseline** (WebGL1). The preview
switches between them, and the export carries both unless it is for
[WebGL2 only](#webgl2-only). The node set is the same, but the quality of
some nodes depends on the tier.

An emitter simulates on the GPU if that is enabled (the default), the graph allows it and the device
supports it, and on the CPU otherwise.

Depth Fade, Depth Sample and Random Depth Point read the depth of the opaque scene. In the preview
that is the preview scene (the studio ground or an uploaded scene) as the viewport camera sees it.
In a game it is the depth the game gives the camera, as the
[runtime's README](https://github.com/jango-git/sparcoon#scene-depth) shows. Depth Fade works only
in the blending render mode. Depth Sample and Random Depth Point read the depth only in the GPU
simulation. On the CPU Depth Sample finds no surface, Random Depth Point always misses, and the
node is marked with a warning.

Random Depth Point gives a birth a point on the surfaces in view, for example for splashes on the
ground. Its Missed is 1 where it found no point, so wire it into Kill on the Spawn sink and set Tries
there, as [Filtering births](#filtering-births) describes. Density chooses how the points spread:

- **Surface** - evenly over the scene's surfaces up to Reference Distance from the camera: closer
  surfaces are thinned to the density of one facing the camera at that distance, farther ones get
  fewer points.
- **Screen** - evenly over the view, so a near surface gets more points per square meter than a far
  one. It costs less than Surface where Kill does not read the point's Normal.

## Filtering births

**Kill** on the Spawn sink rejects a birth when its value is above 0.5. **Tries** is how many times
at most a birth is drawn, each time with other random values, before it stays killed. Any random
point can be filtered this way: on the scene's depth, on a mesh, in a shape or in a volume.

For example, for splashes only on what faces up:

1. Wire the Position of Random Depth Point into Position of the Spawn sink.
2. Wire its Normal into **Dot** with 0, 1, 0, and the result into **Select** that gives 1 where it
   is less than 0.8 and 0 otherwise.
3. Join the result and Missed with **Binary Operation** set to Max, and wire it into Kill.
4. Set Tries to 8.

A mask stored in the vertices of a mesh filters in the same way. Add its attribute to the outputs of
the mesh point with the **Attribute** list on the node, and make a condition of it, for example
through **Select**.

How it works:

- A condition gives 1 for a birth to reject. Max joins several of them.
- The particle keeps the random values of the try that passed, in its update and its look too.
- **Hash** with the particle's ID (**Builtin Attribute**) wired into its Seed gives the same value in
  every try. Use it for a choice made once per particle, such as thinning by the quality level.
  With a random that changes, the tries make up for most of what the thinning removes.
- The emitter's rate counts births, not tries. If a try passes with a chance p, a birth of n tries
  passes with 1 - (1 - p)^n, for example 0.25 becomes 0.9 with 8 tries.
- The random values Kill depends on, and what is made of them for it, are computed in every try, the
  rest of the graph once per birth.
- If nothing random reaches Kill, more tries change nothing, and the Spawn sink shows a warning.
- A particle born from a reaction can inherit the ID, but it does not give the random values of a
  birth drawn again. Pass those through an attribute.

## Simulation space

**Simulation Space** on the Spawn sink is where an emitter's particles and every value of its
graphs live.

- **World** - a particle stays where it was born while the emitter moves on, and its trail stays
  behind.
- **Emitter** - the emitter's own frame: particles, their sizes, trails and ribbons move, turn and
  scale with the emitter.

World Matrix takes a point of the emitter's frame into the simulation space, so a graph that
places its births through World Matrix works in both. Nodes that read the game's scene, the camera
or the lights convert what they read. A value meant in world coordinates enters an Emitter graph
through **From World**, for example gravity pointing down in the world: in an Emitter graph the
Gravity node's acceleration turns with the emitter.

A velocity in an Emitter graph is measured against the emitter. Object Velocity, Object Angular
Velocity and Point Velocity are zero there, except in a particle born from a reaction, which reads
how its source moved against the emitter. The Velocity of a point on a mesh of the game's scene is
how the point moves against the emitter, so a mesh that moves with the emitter adds none.

**Velocity From World** brings a world-space velocity, a wind for example, into an Emitter graph.
With nothing wired it gives how the world moves past the emitter, which makes particles lag
behind a moving emitter or stretch against its motion. Its Position is the point of the emitter's
frame the velocity is taken at, which matters once the emitter turns.

## Quality levels

The game plays every effect at one of three quality levels, **Low**, **Medium** or **High**,
picked for the device. The viewport's Render tab plays the preview at a level, and a reload plays
it at High again.

- Below High fewer particles spawn, 60% at Medium and 30% at Low, and sorting runs less often. At
  Low nothing casts a shadow.
- An emitter that draws a ribbon spawns all its particles. A reaction spawns as many particles as
  set for each particle of its source, whose own particles are already fewer.
- The bars button on an object's timeline row shows it at every level, from Medium, or only at
  High. The game does not create it below that level. Leaving objects out saves more than the
  fewer particles do.
- The **Quality** node passes on one of three values by the level. All three values are computed.
- What a lower level saves is mostly fill - the layers of particles drawn over each pixel, which
  grow when the camera comes close to an effect. Larger particles at Low cover the area the missing
  ones would have and take the saving back, so through the Quality node lower the size or opacity
  at Low rather than raise them.

## Assets and preview

- Images become textures, `.glb` and `.gltf` become meshes, `.hdr` becomes a preview environment.
  TGA and TIFF images are converted to PNG on import. A TIFF loads with 8 or 16 bits a channel,
  compressed with LZW, Deflate or PackBits or not at all, in grayscale, RGB or a palette. A TIFF with
  JPEG compression, floating-point channels or CMYK color does not load, and neither does BigTIFF.
- An image holds color by default and is read as sRGB. An image of normals, masks or noise is
  marked as data in its row and read as it is. The exported module tells the game's programmer
  which textures hold data.
- A `.glb` gives one asset per mesh: its geometry and, for a skinned mesh, its skin, skeleton and
  the clips that move its bones. The material comes from the render graph. Morph targets are left
  out.
- A mesh's eye button draws it in the preview scene where its file places it, for particles placed
  on it to show what they sit on. It is not exported.
- A mesh is sampled as a shape of the effect by Random Mesh Point, in its own space, or as a mesh
  of the game's scene, in the world where the game draws it: by Random Scene Mesh Point without a
  skin, by Random Skinned Mesh Point with one. The game passes the mesh, as the
  [runtime's README](https://github.com/jango-git/sparcoon#meshes-of-the-scene) shows.
- Each of these nodes also gives what else the mesh stores in its vertices: UVs, vertex color or
  attributes of your own. Pick one in **Attribute** on the node, and it becomes an output with the
  value at the point. A direction stored in the vertices, such as a tangent, comes in the mesh's own
  space and does not turn with the mesh.
- An attribute of your own reaches the editor when its name in the `.glb` begins with `_`, as glTF
  requires, and holds only Latin letters, digits and `_`. The editor lists it in lower case.
- A skinned mesh plays one of its clips, picked in its row, at the timeline's time, and Random
  Skinned Mesh Point samples it in that pose. It places points by the areas of the unposed
  triangles, so a stretched part of the pose gets fewer points per area and a squashed part more.
- A mesh bakes into a volume, a signed distance field (SDF), on the screen its row's **Bake SDF**
  opens. A closed mesh bakes as a solid by default, an open one as a shell. The view beside the
  settings shows the surface the bake holds, and **Add to library** keeps it.
- A volume is in the space of its mesh, so a graph moves a particle's position into that space
  before sampling it. Picking a volume in a node sets the node's box and distance encoding.
- A volume downloads as a PNG of its slices, which goes to the game's programmer, as the
  [runtime's README](https://github.com/jango-git/sparcoon#signed-distance-fields) shows.
- The preview is lit manually (Sun, Hemisphere) or by an HDRI environment. Preview lighting is not
  exported, and in the game the effect is lit by the lights of its scene.
- A `.glb` dropped on the **Scenes** section, or a `.gltf` with its buffers and images embedded,
  becomes a preview scene. It is kept whole, with its materials and textures. The viewport's Scene
  tab draws one scene around the effect: **Studio** (the ground) or an uploaded one. Shadows fall
  on it, and Depth Fade, Depth Sample and Random Depth Point read its depth. Animations in the file do not play. A
  scene is saved in the project and is not exported. Most presets come with a scene of their own.
- Meshes and scenes may be meshopt-compressed. A file with Draco geometry or KTX2 textures does not
  load.

## Export

- **Project JSON** - the project together with its assets, for handing to another artist.
- **TypeScript** - an effect module ready for the build. Assets are not included - the game's code
  passes them in.
- **Zip** - the library's images, meshes as `.glb` and volumes as PNGs of their slices, in one
  archive. Files are named as in the library. HDRIs and scenes are not included.

### Shared programs

A GPU builds a separate program for every emitter whose shader code differs, which takes time when
the game loads. Normally the numbers and curves of a graph are part of that code. With **Shared
programs** on, the TypeScript export ships them as data, and emitters that differ only in them run
one program. Emitters of different effects share programs too, if each effect was exported this way.

- It works on WebGL2. WebGL1 shaders and CPU simulation are exported as without it.
- Emitters share a program when their graphs hold the same nodes, connections and node settings.
  Textures must also have the same names.
- Curves and gradients share a program while their total number of anchors stays in the same range,
  so a much more complex curve can still need a program of its own.
- The GPU limits how much data a program takes. The panel shows how much the fullest one uses, and an
  effect over the limit does not export.
- The exported module is larger, and each drawn emitter takes slightly more CPU time every frame.
- The setting is saved in the project.

### WebGL2 only

An exported effect carries shaders for WebGL2 and WebGL1, and a CPU simulation for every emitter.
With **WebGL2 only** on, the TypeScript export leaves out what a WebGL2 device does not run, and the
module is smaller.

- The effect does not run on WebGL1. The game has to pass it a WebGL2 renderer, or creating the
  effect throws an error.
- The CPU simulation stays for the emitters that need it: those with **Try GPU Simulation** off or a
  graph the GPU cannot simulate, those that other emitters react to, and those whose GPU simulation
  some WebGL2 devices cannot hold.
- The graphs no longer show warnings about the limits of WebGL1.
- The setting is saved in the project.

### Sprite sheet

**Bake sprite sheet** on the **Content** screen shoots an effect from one camera into a PNG of
animation frames. An effect seen from one side only can then play as a single textured plane,
in another project.

1. Open **Bake sprite sheet**. It shows what the bake's camera sees.
2. Set the time span, the sheet size and the grid, and switch off the objects the sheet leaves out.
3. Turn the camera to the side the effect is seen from, and press **Fit to effect**.
4. **Bake**, check the frames over a background like the game's, and save the PNG with the **Color**
   button under **Bake**.
5. In the other project, play the PNG with the **Animated Texture** node, with the columns, rows and
   frames of the bake and a particle lifetime of its **Duration**. Take the size of the plane and the
   **Additivity Factor** of its material from the card over the baked sheet.

- The bake has a camera of its own. It moves in its view like the viewport's, or by the numbers under
  **Camera**, and **From viewport** puts it where the viewport's is. It is saved in the project with
  the first change of the settings or the first bake.
- The viewport marks that camera with a violet outline and a line to what it looks at. **Gizmos** in
  the viewport's settings hides them.
- **Fit to effect** plays the effect over the time span of the bake and moves the camera so that all
  of it is in view, from the side and with the field of view it has. Particles spawn at random, so a
  rare one may still leave the view.
- The frames are cropped to what is drawn in any of them, so the effect does not have to fill the
  view. The closer the camera, the sharper the frames, down to where the effect no longer fits.
- The camera sees as far to the sides as its view on the screen is wide.
- **Duration** and **FPS** set the number of frames, and **Frames** sets the FPS. The grid is chosen
  close to a square to hold them, and **Columns** and **Rows** follow each other. A grid set by hand
  stays while it holds the frames without an empty row.
- A sheet holds up to 256 frames in up to 16 columns and rows. When more are needed, the FPS drops.
- An object that is switched off still plays, so its reactions fire, but it is not drawn. This also
  bakes a single emitter or mesh.
- Start plus Duration may go past the timeline's end. A looping effect goes into its next lap, and
  another one plays on until its particles die.
- The color has the preview's light in it. For an effect that the other project lights, see
  [Sheets lit in the other project](#sheets-lit-in-the-other-project).
- Without **Transparency** the color lies over black. That suits an effect that only adds light, and
  the plane then takes an **Additivity Factor** of 1. Any other effect shows as a rectangle.
- The preview scene is not in the sheet. With **Cut by scene** it hides what is behind it, and Depth
  Fade fades against it. Without it nothing cuts the effect, so particles that fall through the ground
  are in the sheet too, and take room in it.
- Glow is kept in the PNG, and **Additivity Factor** says how much of the sheet adds light. One
  number fits fire with smoke only roughly, so bake them into two sheets.
- Particles spawn at random, so each bake differs. The first and the last frame of a looping effect
  do not match.
- The baked sheet plays as separate **Frames**, with a **Cross-fade** as Animated Texture gives it, or
  with the [motion between the frames](#motion-between-the-frames).
- The bake settings are saved in the project. The baked sheet is not.
- An edit of the effect during the bake ends it.
- After a change of the settings or the effect, the last sheet stays in view but cannot be downloaded
  until the next bake or until the change is undone. After a change of the camera it is hidden.
  Switching **Transparency** or **Motion**, or **Color** while **Normals** is on, needs no new bake.

#### Motion between the frames

A cross-fade shows two frames at once, so with few frames the effect doubles and blurs between them.
With **Motion** on, the bake gives one more PNG that says where the content of each frame goes by the
next one. The other project moves the frames along it, and smoke needs fewer of them.

1. Lower the **FPS**, **Bake**, and compare **Cross-fade** and **Motion** over the baked sheet.
2. Switch **Motion** on and save the images with the **Color** and **Motion** buttons under **Bake**.
3. In the other project, mark the motion image as data in its row.
4. Sample the motion image at **UV Frame** of **Animated Texture**.
5. Wire **UV Frame**, **UV Next** and **Factor** of Animated Texture and the sampled motion into
   **Motion UV**, and set its **Strength** to **Motion Strength** from the card over the baked sheet.
6. Sample the color at both outputs of Motion UV and join the two in **Mix** by the same **Factor**.

- Each pixel takes three texture samples, one more than a cross-fade. With **Normals**, sample them at
  the same two outputs.
- A point has one direction. Layers that move apart, and sparks smaller than the way they go between
  two frames, blur or double. The bake warns when the frames match badly.
- The motion image has 32 to 64 pixels for a cell, whatever the size of the sheet.
- The last frame has no motion, so with **Loop** on in Animated Texture the sheet fades from the last
  frame into the first.

#### Sheets lit in the other project

With **Normals** on, the bake gives a second PNG of the same grid, and the color has no light in it.
Smoke baked this way follows the light of the scene it is shown in.

1. Switch **Normals** on, **Bake** and save the images with the **Color** and **Normals** buttons
   under **Bake**.
2. In the other project, mark the normals image as data in its row.
3. Play both images with the same Animated Texture values.
4. Wire the color into **Color** of **Half-Lit Shading** or **Lambert Shading**, and the normals through
   **Normal Map** into its **Normal**.

Smoke, steam or dust of nearly one color can do with the normals image alone.

1. Switch **Color** off, and **Transparency** of **Normals** on.
2. Wire the normals as above.
3. Take the alpha of the image with **Split Color**, join it with a color in **Combine Color** and wire
   that into **Color** of the shading node. **Average color** on the card over the baked sheet is the
   effect's own.

- Without the color image, differences of color within a frame are lost.
- With **Transparency** on for the normals only, the color image is opaque and stretched past its
  edges. Join its RGB with the alpha of the normals image in **Combine Color**.
- A tool that clears or premultiplies color under transparency damages the edges of normals with
  transparency.
- The normals are relative to the camera of the bake, so the plane has to face the camera.
- Wrap, Scatter and Scatter Focus of Half-Lit Shading are not in the sheets. Set them again in the
  other project.
- Shadows that particles cast on each other are lost.
- Where layers overlap, their normals blend by opacity.
- An object without a lighting node, such as fire, is lit by the other project too. Bake it into its
  own sheet with **Normals** off.
- Emission of a lighting node goes into the color, so it dims together with the light.
- A change of the color after the lighting node comes before the light in the other project, so the
  look may differ.

### In a game

Using the effect in a game is described in the
[runtime's README](https://github.com/jango-git/sparcoon#readme).

## Projects

- A project lives in the browser and is autosaved, and `Ctrl+S` saves it as `.json`. There is no
  cloud, no share links and no accounts.
- A project from an earlier version opens in the current one. A removed node stays in the graph
  with an error, and the effect does not export.
- A project saved by a later version of the editor in a newer project format does not open.
- When the game updates the runtime, export your effects again.

## Import from Unity and Cocos Creator

The **Content** screen's **Unity package** and **Project folder** buttons list the particle effects
of a `.unitypackage`, or of a Unity or Cocos Creator project folder, such as `Assets` or `assets`. A
folder must keep its `.meta` files, since materials and textures are found through them. Each
prefab with particle systems is one effect, and its **Load** replaces the project with it.

The import carries over what an effect does, not an exact copy: where particles are born, how
they move, look and fade, and when the effect emits. Random values and noise differ from the
source engine's.

- Each particle system becomes an emitter, and its emission becomes events on the timeline. A
  prefab nested in another is left out of it and imports on its own.
- Trails draw behind each particle, their points recorded by time rather than by distance. Each
  point keeps the particle's color and size from when it was recorded.
- A material carries over its main texture with its tiling and offset, its blend and its tint.
  Multiply blending is drawn as alpha blending. Textures load as PNG, JPEG, TGA or TIFF.
- Noise scrolls with each particle's age rather than with the system's time. Prewarm is left out.
- Mesh particles are drawn as billboards.
- Each emitter's behavior graph opens with a comment listing what the import left out or
  approximated for it. The behavior and render graphs are grouped into comments, one per module of
  the source engine.

### Unity

- Birth, death and collision sub-emitters become reactions, and the particles they fire take the
  color, size, rotation and lifetime the sub-emitter inherits. A birth sub-emitter emits where its
  particle is born, not along the particle's path. An inherited color, size or rotation is the
  parent particle's start value, not its current one.
- A curve over the system's duration, in Start Lifetime, Start Speed, Start Size or Gravity
  Modifier, becomes Timeline Values keyed along each loop of the system. In a system another one
  fires, such a curve is read as the range it covers, and a Gravity Modifier curve as its mean.
- Collision works in the Planes mode: particles bounce off the planes, and a collision
  sub-emitter fires where they hit. The World mode is left out, and so are Lights, Triggers,
  Custom Data, External Forces, and trigger and manual sub-emitters.
- A system with Render Mode None draws only its trails, and one with its renderer off draws
  nothing.
- A custom shader is read as its texture, blend and tint only. A mesh shape emits from a sphere.

### Cocos Creator

- The import reads the 3D Particle System of Cocos Creator 3.x, in the format Cocos Creator 3.8
  saves. 2D particles are not read.
- Velocity, Force and Limit Velocity play in the system's Simulation Space, as Cocos Creator plays
  them on the CPU. A system with Use GPU plays them in the space each one names and leaves out
  Limit Velocity, Noise, Trails and gravity, as Cocos Creator does.
- Cocos Creator draws all start values of a particle with one random number, so its longest-lived
  particles are also its largest and fastest. The import draws each start value on its own.
- A Gravity Modifier curve runs over the system's duration, not over the particle's life.
- A Limit Velocity Dampen of 1 or more holds the speed at the limit at once. A smaller Dampen is
  read as a share of the speed over the limit, not of the whole speed.
- Noise is smooth, at the strongest axis's strength, where Cocos Creator moves each particle by a
  new random amount every frame.
- A stretched particle is drawn centered on its position, not trailing back from it.
- A Random Color start color picks one of the gradient's keys with the alpha key at the same place,
  where Cocos Creator picks the alpha key on its own.
- A system without a material draws with Cocos Creator's default additive material and its
  renderer's texture. Cocos Creator's own materials, which no project holds, draw a soft round
  particle. A material of a project effect blends as the built-in technique of the same name.
- A particle's size is scaled by the scale of every node above the system, whatever its Scale
  Space.

## Interface

The interface is in English, Russian and Ukrainian. A graph is laid out automatically with the
Arrange button, each comment as one block round the nodes it holds.

| Shortcut                     | Action                           |
| ---------------------------- | -------------------------------- |
| `Ctrl+Z` / `Ctrl+Shift+Z`    | Undo / redo                      |
| `Ctrl+C` / `Ctrl+V`          | Copy / paste                     |
| `Ctrl+S`                     | Save the project as JSON         |
| `Ctrl+Space`                 | Content screen                   |
| `Space`                      | Play / pause                     |
| `Left` / `Right`             | Step one frame                   |
| `A`                          | Add node (graph)                 |
| `C`                          | Add comment (graph)              |
| `G` / `R` / `S`              | Move / rotate / scale (viewport) |
| `N`                          | Transform panel (viewport)       |
| `I`                          | Key the selection                |
| `F`                          | Fit view                         |
| `Delete` / `Backspace` / `X` | Delete selection                 |

## Agent API

The editor publishes `window.sparcoon`, an API through which an agent builds an effect in a browser
(usually headless, with calls through `page.evaluate`).

- `scene`, `graph(...)`, `timeline` - edits to objects, graphs and the timeline.
- `edit(body)` - several edits as one undo step, all or nothing.
- `arrange(...)`, `comment(...)` - a graph laid out as the Arrange button does, and nodes gathered
  into a comment.
- `catalog` - a graph's nodes with their inputs, outputs and parameters.
- `assets`, `project` - assets, projects, presets, the Unity and Cocos Creator import and export.
- `spriteSheet` - the sprite sheet bake, its settings and its camera.
- `preview` - playback, frame captures, the viewport camera and the quality level.
- `status()` - the compile result after the last edit.

Inputs and outputs are JSON. `version` goes up on incompatible API changes.

## Development

```sh
npm install
npm run dev
npm run build
npm test
npm run typecheck
npm run lint
```

When reporting a bug, attach a screen recording and the project `.json`.

## License

MIT. See [LICENSE](LICENSE).

Unity is a trademark or registered trademark of Unity Technologies or its affiliates in the U.S.
and elsewhere. Sparcoon Editor is not sponsored by or affiliated with Unity Technologies or its
affiliates.

Cocos is a trademark of Xiamen Yaji Software Co., Ltd. Sparcoon Editor is not sponsored by or
affiliated with Xiamen Yaji Software Co., Ltd.
