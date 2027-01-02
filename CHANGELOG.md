# Changelog

Every notable change to the Sparcoon Editor, as it affects someone making effects in it. The
[site](https://jango-git.github.io/sparcoon-editor/) is updated on releases only. Changes to what
an exported effect needs from the game are in the
[runtime's changelog](https://github.com/jango-git/sparcoon/blob/main/CHANGELOG.md).

## 0.12.1 - 2027-01-02

### Changed

- Exported effects compute colors and normals at medium precision (`mediump`), which the GPUs of
  phones do faster. Scene depth, positions, UVs and noise stay at high precision. Re-export an effect
  to get this for its graph.
- **Animated Texture** and **Flipbook Frame** pick the cell of the sheet once for a particle rather
  than for every pixel, unless a value wired into them differs from pixel to pixel. The UV does not
  count.

### Fixed

- In WebGL1 a particle that shows a cell of a sheet through **Flipbook Frame** could have stray
  pixels of another cell, depending on the device. Re-export the effect to get the fix.

## 0.12.0 - 2026-12-29

### Added

- **Tries** on the Spawn sink: a birth that Kill rejects is drawn again with other random values, up
  to 16 times in all. Any condition wired into Kill becomes a filter for the birth points of any
  random node: by scene depth, on a mesh, in a shape or in a volume. See
  [Filtering births](README.md#filtering-births).
- **Random Mesh Point**, **Random Scene Mesh Point** and **Random Skinned Mesh Point** give any
  vertex attribute of the mesh at the point: UVs, vertex color or attributes of your own. Pick it in
  **Attribute** on the node. A mesh already in a project has only its UVs. To get the rest, delete it
  and import its file again. See [Assets and preview](README.md#assets-and-preview).
- The agent API lists each mesh's vertex attributes, and `setParams` declares them on a node in its
  `attributes`.

### Changed

- Exported effects are built for sparcoon 0.30. Update the game to it and re-export every effect.
- **Random Depth Point** has no Normal Filter, Direction, Angle and Tries any more. The Tries of the
  Spawn sink replace its own, and a condition wired into Kill replaces its filter by the normal.
  Projects are converted when they open: the filter becomes nodes of the graph, and a Missed that
  was wired nowhere goes into Kill. Where Missed was wired to something other than Kill, the point
  is now drawn once, so it misses more often.
- In a converted project the tries now also cover what else is wired into Kill. If Kill has a
  condition on a random point besides Missed, such as its height, more births pass it. Lower the
  emitter's rate to keep the density. The points themselves land in other places than before.
- Where the Seed of a Random Depth Point is wired to a value of your own, every try gets the same
  point, so it misses more often. Unwire the Seed to let the tries work.
- Projects are saved in a new format, which earlier versions of the editor do not open.

## 0.11.2 - 2026-12-27

### Added

- **WebGL2 only** on the **Content** screen: the TypeScript export has no WebGL1 shaders, and no CPU
  simulation for the emitters the GPU simulates, so the module is smaller. The effect then does not
  run on WebGL1. It is off by default. See [WebGL2 only](README.md#webgl2-only).
- The agent API's `project.setWebGL2Only` switches it.
- An emitter dragged by its name on the timeline moves up or down. Emitters are drawn in this order,
  the lower over the upper. See [What an effect is made of](README.md#what-an-effect-is-made-of).
- The agent API's `scene.moveEmitter` moves an emitter in that order.
- **Distance to Camera** measures to the particle's center with **Measured To** set to `particle`.
  This distance can also feed the transform, for example to scale particles by it.

### Changed

- Curves and gradients cost less on the GPU and in the exported module. A smooth curve compiles to
  the smooth pieces it is made of instead of many straight ones, still within 1/256 of its range.
  Export the effects again to get it. How much an effect gains shows in its operation counts.
- **Compose Transform** costs less for every vertex, with the same result. Export the effects again
  to get it.

### Fixed

- An edit that rebuilds an emitter no longer moves it over the others in the viewport, in captures
  and in sprite sheet bakes. The viewport draws the emitters in the order the exported effect does.

## 0.11.1 - 2026-12-23

### Added

- **Bake sprite sheet** on the **Content** screen shoots the effect, or some of its emitters and
  meshes, into a PNG of animation frames. The screen plays the result and gives the size of the plane
  that shows it. The light is baked in, or the normals come as a PNG, with the color or without it, and
  the sheet is lit where it is used. See [Sprite sheet](README.md#sprite-sheet).
- The bake has a camera of its own, saved in the project and marked in the viewport. It moves in the
  bake's screen, and **Fit to effect** places it to see the whole effect.
- With **Motion** on, the bake also gives an image of the motion between the frames, and the new
  **Motion UV** node plays the sheet by it. The frames move into each other instead of fading, so
  smoke needs fewer of them. See
  [Motion between the frames](README.md#motion-between-the-frames).
- The baked sheet plays as separate frames, with a cross-fade or with the motion.
- The agent API's `spriteSheet` sets and runs the bake, and fits its camera.

### Fixed

- An agent capture on a transparent background keeps additive light and blends the effect as the
  viewport does. Before, glow without smoke behind it was lost.
- An agent capture or overdraw count right after an edit no longer shows an emitter as it was before
  the edit while its GPU program builds.
- `Esc` while a number is typed on the **Content** screen or in the SDF baker cancels the edit and no
  longer closes the screen. In the SDF baker it goes back to the library.
- Warnings are readable in the light theme.
- With the **Content** screen opened by `Ctrl+Space`, the keys of the panel under it no longer act.

## 0.11.0 - 2026-12-21

### Added

- **Random Depth Point** gives a birth a point on the opaque scene the camera sees, with an optional
  filter by the surface's normal and a choice of density: even over the scene's surfaces or even
  over the view. It works in the GPU simulation only. See
  [Rendering and simulation](README.md#rendering-and-simulation).
- **Kill** on the Spawn sink kills a particle at its birth. Such a particle fires no birth or death
  reactions.

### Changed

- **Depth Sample** finds no surface where the scene's depth turns more than 88 degrees away from
  the camera, such as across the gap between an object's outline and the scene behind it.
- Exported effects are built for sparcoon 0.29. Update the game to it and re-export every effect
  with Depth Sample.

## 0.10.1 - 2026-12-16

### Added

- **Shared programs** on the **Content** screen: the TypeScript export ships the graphs' numbers and
  curves as data, and on WebGL2 emitters of the same structure share one GPU program, across effects
  too. It is off by default, and effects exported without it stay as they were. See
  [Shared programs](README.md#shared-programs).
- The agent API's `project.setSharedPrograms` switches it.

## 0.10.0 - 2026-12-12

### Added

- A play with a duration can have a rate curve, switched on in the timeline inspector. It
  multiplies the rate from the play's start to its end. See [Timeline](README.md#timeline).
- TGA and TIFF images load into the library and are converted to PNG. See
  [Assets and preview](README.md#assets-and-preview).
- The agent API's `timeline.updateEvent` and `timeline.updateReaction` take a play's `rateCurve`.
- Particle effects import from Unity, a `.unitypackage` or a project folder, and from Cocos
  Creator, a project folder. See
  [Import from Unity and Cocos Creator](README.md#import-from-unity-and-cocos-creator).
- The agent API's `project.listParticleEffects` and `project.importParticles` import from Unity
  and Cocos Creator as the Content screen does.
- Named signals: a particle raises one on every update where its input on the **Update** card is
  above 0.5, and a reaction can fire on it. See
  [Reactions and inheritance](README.md#reactions-and-inheritance).
- The agent API's graph handle declares signals with `addSignal`, `renameSignal` and
  `removeSignal`, `get()` lists them in `signals`, and `timeline.addBurstOnSignal` and
  `timeline.addPlayOnSignal` add reactions on them.

### Changed

- Exported effects are built for sparcoon 0.28. Update the game to it and re-export every effect.

### Fixed

- The agent API's preview captures, overdraw counts and `status()` wait until the images, HDRI
  environments, scenes and volumes of the project have decoded. A capture right after
  `project.load` could show particles without their texture.
- In an agent `preview.captureSequence`, an emitter simulated on the GPU no longer stops moving
  after the first frame.

## 0.9.0 - 2026-12-07

### Added

- An image's row marks it as data (normals, masks, noise). The preview reads a data texture as it
  is, where it read every image as sRGB color before, and the exported module tells the game's
  programmer which textures hold data. See [Assets and preview](README.md#assets-and-preview).
- The agent API's `assets.setTextureContent` marks a texture as color or data, and `assets.list()`
  gives each texture's `content`.

## 0.8.0 - 2026-12-07

### Added

- Simulation Space on the Spawn sink: in Emitter, an emitter's particles live in its own frame and
  move, turn and scale with it, trails and ribbons included. World keeps them in the world, as
  before. The From World node brings a world-space point or direction into an Emitter graph. A
  velocity there is measured against the emitter, so Object Velocity is zero in it, and the
  Velocity From World node brings a world-space velocity in. See
  [Simulation space](README.md#simulation-space).
- Quality levels. The game plays effects at Low, Medium or High, picked for the device: below
  High fewer particles spawn and sorting runs less often, and at Low nothing casts a shadow. The
  bars button on an object's timeline row shows it only from Medium or only at High, and the game
  does not create it below that. The Quality node passes on one of three values by the level. The
  viewport's Render tab plays the preview at a level. See [Quality levels](README.md#quality-levels).
- The agent API's `scene.setMinQuality` sets the level an object is shown from, and
  `preview.setQuality` plays the preview at a level.
- Random Scene Mesh Point and Random Skinned Mesh Point give a random point on a mesh of the
  game's scene, in the world where the game draws it, a skinned one in the pose of its skeleton,
  and the surface's velocity there. Wired into the spawn, the velocity sends a particle off
  with the surface's motion. In the update, with the particle's seed, a particle stays on its point
  of the moving surface.
- A particle emitter's Geometry takes Variants: several meshes of the library, each with a
  weight, of which each particle draws one, all in one draw call. Unwired, the weights pick a
  particle's mesh. The Variant slot of the surface sink picks it from the graph, by index in the
  list. The agent API sets both through the sink's `geometry` and `variants` parameters in one
  `setParams`.
- A mesh from a `.glb` keeps its place in the file, and a skinned one its skin, skeleton and the
  clips that move its bones. Its row picks the clip the preview plays at the timeline's time.
- A mesh's row shows the mesh in the preview scene, where its file places it.
- The agent API's `assets.setMeshPreview` sets whether a mesh is shown in the preview scene and the
  clip it plays, and `assets.list()` gives each mesh's settings and clips.

### Changed

- The bundled presets cost less to draw. Large soft sprites use the octagon geometry, and
  Destruction's two large chunk emitters and Portal's two shard emitters are one emitter each,
  drawing their meshes as variants.
- In Shield, Portal, Destruction and Lightning Crack, the emitters whose particles follow the effect
  simulate in Emitter space. Moved, turned or scaled in the game, their particles turn and scale
  with it, and the trails of Shield's and Destruction's bolts and of Portal's sparks and grit move
  with it.
- A behavior graph computes only what its outputs read: an output of a node nothing reads, such as
  the normal of a Random Mesh Point placing particles by its position, costs nothing. Random values
  drawn after an unread one change, so particles may spawn at other points. Hash and Random Mesh
  Point keep their values. An exported effect changes once re-exported.
- The timeline's name column widens to the longest name with its row's buttons, from 200 to 480
  pixels. A width dragged by hand holds until the divider is double-clicked.
- A graph's sinks, Object cost and Total cost count what the graphs compile to, so work the nodes
  share is counted once, and a sink shows a dash until its graph compiles. A node's own number
  counts the operations of its code, a vector operation per component and a transcendental function
  as four adds.
- A value that is the same for a whole frame and is computed from vectors or with a transcendental
  function is computed once on the CPU instead of for every particle or vertex. In the bundled
  presets these are the aim of Shield's bolts and the crack's heading in Lightning Crack, which
  follows the object's velocity. An exported effect changes once re-exported.
- A value that several nodes compute alike, such as two Gravity nodes with the same settings, is
  computed once in a CPU simulation and in what an effect computes on the CPU each frame. An
  exported effect changes once re-exported.

### Fixed

- The Spawn sink of an emitter could show Try GPU Simulation unchecked while it was on. A node of
  a project saved before one of its parameters existed showed `undefined` in that parameter's
  list. A project now opens with every parameter at its value or default, and saves it.
- Arrange could lay one card over another in a graph, or a comment, holding parts no wire joins.

## 0.7.0 - 2026-11-26

### Added

- The viewport's Camera tab shows the camera's position, the point it orbits and looks at, and its
  field of view, and moves the camera when they are edited.
- A saved project file holds the viewport camera, and opening it, or a preset with one, puts the
  camera there. A file without one opens with the default camera. Moving the camera is not an
  undo step. A reload keeps the camera where it was.
- The bundled presets open with the camera set on their effect.

### Changed

- The viewport camera orbits up to 50 units from the point it looks at, was 30.

### Fixed

- The project name field takes the width of the Project block, so long names fit.

## 0.6.0 - 2026-11-26

### Added

- A ribbon's Section splits it into ribbons of that many particles each, 2 to 256, so one burst of
  that many draws one ribbon. A warning shows while a spawn of the emitter is not a burst of a
  multiple of it.
- Agent API version 4: `preview.getView()` gives the viewport camera's position, the point it
  orbits and looks at, and its field of view, and `preview.setView({ position, target, fov })`
  places it there. `comment(ownerId, graph, text, { nodes, comments })` gathers nodes and comments
  into a new comment, which `arrange()` then lays out as one block.
- Random Mesh Point has Seed and Salt inputs, as Hash has: the same seed and salt give the same
  point, in either phase and in any emitter. The seed defaults to the particle's.

### Removed

- The Void scene. A project saved with it opens with the studio ground, and the agent API's
  `assets.setScene("void")` throws as for any unknown scene.

### Changed

- Random Mesh Point in the update keeps a particle's point instead of drawing a new one every
  frame. A seed that changes with time draws a new one.
- Arrange keeps the comments. Each is laid out as one block round the nodes it holds, with nested
  comments inside it, and a comment holding no node is removed. Parts of a graph that no wire joins
  are kept next to each other.
- Campfire, Destruction, Energy Shield, Fireflies, Lightning Crack and Sparks come with preview
  scenes, which stay in the editor and are not exported. The presets' graphs carry comments naming
  their stages.
- Sparks bounces off the preview scene through Depth Sample instead of off a ground plane, so it
  runs on the GPU simulation only.
- Campfire burns under a tent. Its smoke slides along the tarp, and its embers and sparks collide
  with it, through an SDF of the tarp.
- Destruction's debris, sparks, dust and shockwave stop at the walls of a ruined house through an
  SDF of the walls, and its pillar stands from the first frame.
- Energy Shield discharges arcs into the objects round its pad, has a flowing sheet under the
  hexagons, and throws off smoke and sparks at each hit.
- Lightning Crack's storm walks a closed 16 s loop, so its timeline loops instead of playing
  forever.
- Fireflies fly round the trees, kept off the trunks by an SDF, and land back on their rock. The
  flock is 3072 instead of 2500.
- Portal draws its sparks in from a funnel in front of it, and has concrete grit crawling to its
  foot and concrete shards hanging round it.
- The preview's lights are brighter by default: the sun at 4 instead of 2.2, the sky and ground
  fill at 2 instead of 0.7.

### Fixed

- A node card is as wide in Firefox as in Chromium, so a graph arranged in one keeps its wires
  straight in the other.
- The type of a behavior sink's attribute shows in full instead of cut off.
- Arrange no longer runs two wires along one stretch where they swap rows between columns, as it
  did in the Portal's Grit trail.
- Destruction's shockwave no longer lights up the square of ground it never reaches as it fades.
- On the GPU simulation a Read State of the id, or a Hash or Random Mesh Point left on its default
  seed, gave every newborn of a burst the same value on the emitter's first lap.

## 0.5.0 - 2026-11-25

### Added

- Preview scenes. A `.glb` dropped on the **Scenes** section of the Content screen is drawn around
  the effect in place of the studio ground, with its own materials, and the viewport's Scene tab
  picks it, **Studio** or **Void**. Shadows fall on it, and Depth Fade and Depth Sample read its
  depth. Scenes are saved in the project and never reach the TypeScript export.
- Meshes and scenes load from meshopt-compressed files.

### Changed

- The project file is smaller. Mesh geometry takes about an eighth of the space it did. A project saved by this version does not open in an earlier one.
- The Ground switch of the viewport's Scene tab is gone: the **Void** scene shows no ground.
- Agent API version 3: `project.get()` returns a promise, a capture keeps the scene with
  `scene: true` instead of `ground: true`, and `assets` has `addScene(fileName, data)` and
  `setScene(name)`.
- The presets draw fewer layers where they used to slow a close camera down. The smoke and dust of
  Lightning Crack, Destruction, Fireworks and Portal are fewer, denser puffs that die once they
  have faded, and soft smoke sorts every 10 frames instead of every 2. Up close the Lightning
  Crack draws about half the layers it did, the Destruction cloud about two thirds.
- In Lightning Crack the flash and the light on the ground are one particle each for the lap
  instead of a stream of short ones stacked over each other, and the flash has no size between
  strikes. The Destruction shockwave is not drawn outside the blast.
- The Shield dome is drawn on a half sphere, the `Dome` mesh in its library, instead of a whole
  sphere with the lower half cut away. Its shards have no size until they break off.
- The Campfire smoke holds each frame of its sheet instead of blending two, the Portal horizon's
  swirl takes 6 noise octaves instead of 8, and the Sparks preset casts no shadow.
- The Lightning Crack lays its crack segments twice as densely along the path, so the crack reads
  as one split instead of separate pieces.

## 0.4.0 - 2026-11-20

### Changed

- On the CPU simulation the random values of an emitter repeat from run to run, as on the GPU. A
  newly built effect played with the same frame times spawns the same particles. A Random in the
  update still draws another value every frame. An effect gets it once re-exported, and needs
  sparcoon 0.25.
- On a phone or tablet without a mouse, Example effects leads to the
  [examples page](https://jango-git.github.io/sparcoon/), where the effects play in the browser.

### Fixed

- A project saved before 24 July 2026 with Read Attribute nodes opens with them as Builtin Attribute
  or Custom Attribute nodes, and a Read Attribute Components node as Custom Attribute Split. Before,
  they stayed in the graph with an error and the effect did not export.

## 0.3.0 - 2026-11-19

### Changed

- An edit that rebuilds an emitter simulated on the GPU no longer pauses the preview while the new
  simulation program builds. The previous emitter runs until it has built, then the new one takes
  over.
- A GPU simulation program the driver rejects shows as an error of the behavior graph. Before, the
  preview switched to the CPU simulation without saying so.

## 0.2.1 - 2026-11-19

### Fixed

- The editor loads again. 0.2.0 stopped at start with `process is not defined`.

## 0.2.0 - 2026-11-18

### Changed

- On the CPU simulation the update skips dead particles, as the GPU one does. The saving is
  largest for graphs with noise on mostly empty emitters. An effect gets it once re-exported.
- Exported effects share their shader helpers instead of each carrying its own copy.
- An emitter or a mesh gets a shadow program only with Cast Shadow on: an export without it holds
  none. In a project of 15 effects the two changes take the effects from 1063 KB to 702 KB
  minified. An effect gets them once re-exported.

### Fixed

- A removed Timeline Value no longer stays live in the export as a parameter that sets nothing,
  and a mesh's one no longer leaves its keys behind.
- Renaming a Timeline Value that another node also reads leaves that node its keys and live mark.
- A graph whose shader the GPU driver rejects shows as an error with the first line of the driver's
  message, in the graph panel and in the agent's `status()`. Before, it showed as working and drew
  nothing.

## 0.1.0 - 2026-11-15

### Added

- An emitter can have a ribbon graph beside its render and trail graphs. The ribbon is a band
  through its particles in the order they were born. Its UV runs along it by each point's age over
  its lifetime or repeats every given number of particles. With Head on, while a play emits, the
  ribbon reaches on from its newest particle to the particle a birth would seed now. The ribbon is
  marked with a warning when bursts of several particles or reactions would weave it between births
  from different places, or when Head is on and no play would show it.
  The agent API turns it on with `scene.setRibbon` and edits it as the `"ribbon"` graph.
- Draw Particles on the render graph's surface. Turned off, the particles are simulated but not
  drawn, for an emitter shown by its trail or ribbon alone. Such an emitter cannot sort, and one
  that draws nothing at all is marked with a warning.
- Sort Every works on GPU-simulated emitters, which used to report that depth sorting had no
  effect on them. A sorted emitter is rebuilt when sorting is turned on or off.
- The SDF Sample node gives the signed distance from a point to a surface and the outward normal
  there, read from a volume asset. Field Collision bounces particles off any surface given by such
  a distance and normal. Both run in the simulation on either backend.
- A mesh asset bakes into a volume asset (an SDF) on the baker screen its row on the Content screen
  opens. The box, resolution, distance band and solid or shell mode are set there, beside a 3D view
  of the mesh and the box, and the bake shows in it as the surface it holds at a chosen distance
  before it is added to the library. Picking a volume in an SDF Sample sets the node's box and
  distance encoding from the bake. A volume downloads as a PNG atlas of its slices, which goes to
  the game's programmer. The agent API bakes one with
  `assets.bakeVolume`.
- The Depth Sample node gives the signed distance from a point to the rendered scene and the
  normal there, read from the camera's depth of the frame before, so Field Collision bounces
  particles off whatever the scene holds. It runs only in the GPU simulation, and the node is
  marked with a warning on an emitter simulated on the CPU. An exported effect with it needs the
  scene depth from the game, as Depth Fade does, and `camera`.
- Export zip on the Content screen downloads the library's images, meshes as GLB and volumes as
  PNG atlases in one archive, each file named as in the library. HDRIs are left out. The agent API
  gives the archive with `project.exportZip`.
- A project names the editor version that saved it. A project file saved in a later project format
  does not open, with a message naming that version, instead of opening with what this version
  does not know left out.

### Changed

- The presets simulate every emitter on the GPU that can be, sort only the emitters that blend
  (smoke, dust and similar), and the emitters' capacities fit the most particles each one has alive
  at once.
- In the Portal preset the sparks drawn into the portal leave a trail of the spiral they come in
  along.
- A mesh's row on the Content screen counts its users - the nodes sampling it and the surfaces
  drawing it - as a texture's row does.

### Fixed

- Global and Local in the Gizmo settings show their tooltips.
