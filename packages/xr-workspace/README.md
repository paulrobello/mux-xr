# XR Workspace

`@par/xr-workspace` is a private TypeScript package for apps that render with Three.js and WebXR. The app owns the renderer, session, reference space, frame loop, and input routing; the session, hit-test, anchor, room-scan and depth helpers below are optional. Mount the pieces you need in your Three.js scene.

`createComfortVignette(scene)` shades the top, bottom and outer temple of each eye, keeping the inner edges clear. Call `update(deltaSeconds, moving)` each frame, including while stopped so it fades out. Games with their own motion curve can call `setOpacity(value)` directly with a value from 0 to 1. Use `reset()` to clear it immediately on pause or tracking loss and `dispose()` at teardown.

For a sibling app, add `"@par/xr-workspace": "file:../mux-xr/packages/xr-workspace"` to its dependencies and run `bun install`. Adjust the path to match your checkout. Use the Three.js and troika-three-text versions the package declares as peer dependencies, so the app and the package share one copy of each (an app that configures troika, for example with `configureTextBuilder`, then reaches the package's labels too), and a bundler that reads TypeScript exports. Import from `@par/xr-workspace`. `updateScalableLabel` changes a label's text and does nothing when the text is unchanged.

For yellow work gloves, pass `variant: 'yellow-gloves'` to `createStandardHand` with the included generic-hand meshes. The fitted cuffs and textured grip panels follow tracked joints or controller poses. Omit the variant for the original hand.

| Component                  | Integration                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Environments               | Call `createEnvironmentController(parent)` for the built-in procedural worlds, which load as separate chunks on first use. Or supply a record keyed by your own world IDs whose values are factories or `{ load() }` loaders. `ENVIRONMENT_LOADERS` (also at `@par/xr-workspace/environments/loaders`, which has no runtime imports, so a host can build its picker table without loading Three.js) is the built-in loader table, and `ENVIRONMENT_FACTORIES` is the same set bundled eagerly. A world that has not loaded yet leaves the current one mounted until it arrives, and the optional fourth argument reports each late mount. A new world is built before the current one is released, so a factory that throws keeps the world that was showing, and a failed world is retried once the environment is turned off and on again. Call `select` to switch worlds or apply a new accent: when only the accent changes, the controller calls the instance's optional `setAccent(color \| null)` to retint in place, and every built-in world implements it. Use `enabled: false` for full passthrough (see Mixed reality). Call `update(deltaSeconds)` each frame and `dispose()` at teardown. `createFrameUpdaters()` gives a host its own per-frame updater list, and an updater may unregister itself mid-frame. |
| Hands and arms             | Pass `handColor` and `armColor` to `createStandardHand` as `#rrggbb` strings. For an opt-in material treatment, pass `theme: { hand: { color, roughness, metalness, emissive, emissiveIntensity }, sleeve: { ... } }` or call `setTheme(theme)` and `setTheme(null)` to reset it. Call `setColor` to retint at runtime. An omitted arm tint follows the hand. `setArmVisible` hides or shows the elastic arm and `setArmGlow` sets its self-lit colour. The elastic forearm flares into the loaded hand model’s wrist opening and follows its tilt in controller and tracked-hand poses, and a procedural fallback flare keeps the wrist end shaped when no profile is supplied. The arm fades out within 0.3 to 0.55 m of the eye so a raised hand does not draw it across the view; pass `armNearFade: false` to keep it opaque. Pass `armPulse: true` to wire a traveling light into the arm shader: `setArmPulse({ head, width, intensity })` moves its bright head from the shoulder anchor (0) to the wrist (1), and `setHandFlash(0..1)` briefly brightens the hand skin for the landing. Feed the tracked Three.js hand or controller pose into the visual. Hand sampling and contact probes are available separately.                                                                                               |
| Wrist and radial menu      | Give `createRadialMenu` two to eight app-defined items and an optional `accentColor`. Supply `theme` to override the glass, selected, cancel, text or outline colors for your app. Omitting it keeps the library appearance. Use `createXrRadialMenu(scene, dispatch)` for a viewer-facing wheel that supports either controller laser, thumbstick selection and the tracked-hand menu gesture. Forward `selectstart` to `handleSelectStart(source)` and `select` to `handleSelect(source)` before gameplay. A true return consumes the select. Call `update(frame, referenceSpace, timeSeconds, items, busy)` in the XR loop, `reset()` on session exit and `dispose()` on teardown. For a custom layout, `createStickRadialNavigation` exposes `selectionFor(controller, rayAction)` to combine a controller’s ray with its stick choice. For a standalone `createRadialMenu` widget, mount its root, call `open` and `update(deltaSeconds)`, and route a pick through `actionAt`. `createWristMenuWatch` accepts a caller-owned button and reports when hand contact activates it. `createHandMenuGesture` is an opt-in sustained thumb-to-ring gesture that returns its hand's `XRInputSource` once per hold.                                                                                                            |
| Widgets                    | Mount a clock, timer, note, picture frame, performance gauge, or your own `SpatialWidget`. Pass wall-clock time in milliseconds to `update`. A widget can expose `activate(target)` and `setPointed(pointed)` for the host to route control hits and hover.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Keyboards                  | `createSpatialKeyboard` supports flat or curved panel keys and Keyborb. Feed a picked object to `press`. The `onKey` callback receives a semantic key and a snapshot of its modifiers. Call `update` after animating the orbs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Menu panels                | `createMenuPanel({ name, rows })` lays out rows of cells top-down: a cell with `onSelect` is a button, one without is text, and several cells in a row share its width by `weight`. `pinnedRows` and `pageSize` add paging with its own previous and next cells. Route a hit through `cellAt` and `activate`, highlight with `setHovered`, and change text with `setLabel`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Portal occlusion           | Apply `PortalOcclusion.mask(root)` to the local props that a portal obscures. Call `update(openings)` with the active mouths and their local radii before drawing. A mouth that is hidden, or sits under a hidden ancestor, does not occlude. Each uniformly scaled mouth faces local +Z. Use separate materials for the destination view. Built-in materials are handled through `#include <project_vertex>`; a custom vertex shader without it writes `portalOcclusionWorldPosition` itself under `#ifdef USE_PORTAL_OCCLUSION`, and a shader that does neither compiles unchanged and is never occluded. Call `dispose()` when the masked props leave the scene; later `material()` and `mask()` calls build fresh variants.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Pointer and buttons        | Optional. `createPointer()` returns the nearest visible hit among the roots you pass, from an origin and direction or from an XR target-ray object. `createButtonEdges()` reports the frame a gamepad button went down or up, and `createAxisRepeat()` turns a held thumbstick axis into repeated steps.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Session                    | Optional. `createXrSession(renderer, options)` requests the session, picks the first reference space the headset accepts, reports start, end and recenter, and asserts fixed foveation every frame. It asks for medium foveation: three.js defaults to the maximum, which shows on a Quest 3 as blocky, tinted rectangles in the corners of the view. `createArSession` is the same with `mode: 'immersive-ar'`. See Session negotiation below for features, depth sensing, DOM overlay, framebuffer scale and frame rate.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Draw order and control ids | `keepAbove(root, order = OVERLAY_RENDER_ORDER)` draws everything under a root after the rest of a single-pass scene, including objects added later, so menus are not washed out by additive scenery. Groups take `order` and their descendants keep their relative orders; objects with no group between them and the root, such as a label passed as the root, are raised to at least `order`. Removed subtrees are forgotten. The returned function stops tracking. Every control the package creates carries a stable `userData.controlId`; `findControl(root, id)` finds one for automated checks.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

```ts
import {
  createEnvironmentController,
  createSpatialKeyboard,
  keyboardKeyLabel,
  type WorkspaceColors,
} from '@par/xr-workspace';

const colors: WorkspaceColors = {
  handColor: '#d49062',
  armColor: '#4069b0',
  accentColor: '#68d6ff',
  environmentAccentColor: '#e09c55',
};
const worlds = createEnvironmentController(scene);
worlds.select('hangar', colors);

const keyboard = createSpatialKeyboard({
  style: 'panel',
  curvatureDegrees: 35,
  onKey(key, modifiers) {
    const text = keyboardKeyLabel(key, modifiers.shift);
    handleKey(key, text, modifiers);
  },
});
keyboard.root.position.set(0, 1.05, -0.75);
keyboard.root.scale.setScalar(0.38);
scene.add(keyboard.root);
```

For near-hand Keyborb typing, mount the keyboard with `style: 'keyborb'`, pass its root to `createKeyborbInput().begin`, and feed the input helper each hand's tracked fingertip positions in world space. Pass committed printable keys and activated modifier keys to `keyboard.press`. Call `animate(deltaSeconds)` before `keyboard.update()`, and `reset` when the keyboard deactivates or the session ends. Hosts can also use ordinary ray picks to press either style.

The fonts and hand models ship in the package's `assets/` folder. In a build script, `await stageWorkspaceAssets('public')` from `@par/xr-workspace/stage-assets` copies them to the default paths, or run `bun x xr-workspace-assets public`. Otherwise serve the Noto files and license notices from [public/fonts](../../public/fonts) at the app's `/fonts/` path, or call `configureLabelFonts` with their URLs before creating any UI. Serve the standard hand models from [public/assets/xr-hands](../../public/assets/xr-hands) at `/assets/xr-hands/` or set `assetUrls` when creating a hand. The [hand asset provenance and license](../../assets-source/xr-hands) are in the repository.

- Use `createStickyNoteWidget(null, { id, text, onRead, onClose })` for notes. Route hits to `activate`. The first press on the corner arms Delete, and a second press on the confirm within `STICKY_NOTE_CONFIRM_MS` calls `onClose(id)`. Pass the full text through `stickyNotePages` to build a reader, and save or delete notes in your app.
- Use `createPictureFrameWidget(null, { image, depth, onDepthView, onClose })` for flat, depth, or stereo pictures. Its close control calls `onClose(id)` through `activate`. Supply a decoded canvas with its width and height, plus an optional right-eye canvas. You can provide up to two picker actions through `picker.actions`. The app loads and stores images. Canvases stay caller-owned by default. Pass `ownsCanvases: true` to let the frame clear them on replacement or disposal.
- Use `createPerfGaugeWidget()` with `setPerfSample({ fps, worstFrameMs, targetHz })` about twice a second. Include `shownPanes` to show the count. Call `resetPerf()` at the start of an XR session.
- The clock, timer, note and performance gauge draw their body, face and the parts stacked in front of it in an order of their own, from `stackOrder(depth)`, all below `0`. They then layer correctly when a host draws the widget as an overlay with the depth test off. Keep label backplates and text above `0`.

Mux XR uses the toolkit's environments, hand visual and sampling, radial and wrist UI, clock, timer, note, picture and performance widgets, and keyboard geometry and input primitives. Its scene still owns spatial manipulation, focus, persistence, terminal routing, dictation, and service widgets.

Use `createWeatherWidget()` for US ZIP forecasts and call `setWeatherZip(zip)` after mounting its root. The default fetcher requests `https://api.zippopotam.us` and `https://api.weather.gov` directly. Allow both HTTPS origins in your app's `connect-src` policy. Pass `fetchWeather` to use a different data source. Mux XR supplies its paired companion fetcher while its streamer restricts HTTPS connections to the same origin.

For a tracked-hand menu, create one `createHandMenuGesture()` recognizer per session. In the XR frame loop call `gesture.update(frame, referenceSpace, timeSeconds, enabled)`. A returned input source identifies the hand that held its thumb and ring fingertip together for 550 ms with the index and middle fingertips clear. Open the menu or dismiss it if that hand already owns it. Pass `false` during grabs or other conflicting interactions. A fresh gesture requires releasing the fingertips. Call `gesture.reset()` when ending the session.

## Widget close contract and labels

Every widget's close control is tagged with `userData.widgetControl === WIDGET_CLOSE_CONTROL` (`'close'`) and `inputAction: 'widgetControl'`. `isWidgetCloseControl(object)` tests for it, and `markWidgetClose(object)` tags your own. Route every control hit, close included, to `widget.activate(hit)`. The widget calls its `onClose`, and your app removes and disposes the widget there. Widgets that take `onClose`: `createClockWidget(kind, envMap, { onClose })`, `createTimerWidget(envMap, { onClose })`, `createPerfGaugeWidget(envMap, { onClose })`, `createWeatherWidget(envMap, { onClose, ... })`, `createPictureFrameWidget(envMap, { onClose, ... })` and `createStickyNoteWidget(envMap, { onClose, ... })`.

`createScalableLabel(text, width, height, { color })` sets the text colour (white by default). `setScalableLabelColor(label, color)` recolours it later, and the colour persists through `updateScalableLabel`. A text batcher that draws label text should set `label.userData.labelBatchInvalidate` to a function that marks its member data stale. With `backplate: false`, no backplate texture is built and `userData.labelBackgroundTexture` is `null`.

## Hands, arms and haptics

`applyArmPulse(material)` and `applyArmNearFade(material, fade | false)` share one patch registry per material. They compose in any order, re-applying either is idempotent, `applyArmNearFade(m, false)` removes only the fade, and a hook the material already had runs first.

`setHandFlash(flash)` sets the emissive intensity to `handFlashIntensity(base, flash) = base + HAND_FLASH_BOOST * flash` (2.5), where `base` is the hand's intensity after its theme is applied. On the standard hand this covers the skin and the wrist caps.

`createHaptics({ minIntervalMs = 0 })` returns `pulse(target, intensity, durationMs)`, `pulseAll(targets, intensity, durationMs)` (how many controllers accepted) and `preset(target, 'tick' | 'press' | 'confirm' | 'error' | 'hit')` (values in `HAPTIC_PRESETS`). `target` is an `XRInputSource` or a `Gamepad`. It uses `hapticActuators[0].pulse(value, ms)` and falls back to `vibrationActuator.playEffect('dual-rumble', …)`. Intensity is clamped to 0..1, thrown errors and rejected promises are swallowed, and each target is rate-limited by `minIntervalMs`.

## Session negotiation

`createXrSession(renderer, options)` negotiates and owns one WebXR session; `createArSession(renderer, options)` is the same with `mode: 'immersive-ar'`.

- `mode` (default `'immersive-vr'`) and `referenceSpaces` (default `['local-floor', 'local']`, tried in order).
- `requiredFeatures`: the request fails unless every one is granted. `optionalFeatures` defaults to `['hand-tracking']`; reference spaces are added automatically.
- `depthSensing: XRDepthStateInit` is passed through and adds `'depth-sensing'`. `domOverlay: Element` is sent as `domOverlay: { root }` and adds `'dom-overlay'`.
- `framebufferScale` is applied with `renderer.xr.setFramebufferScaleFactor` before each session starts. `targetFrameRate` is requested after each start, using the nearest entry in `session.supportedFrameRates` (`nearestFrameRate(target, supported)`); `targetFrameRate` on the session reports the outcome.
- `foveation`, `onStart(session)`, `onEnd(session)`, `onReset()`, and `xr` for tests.

`enter(options?)` resolves once presenting. `exit()` ends the session, or cancels an `enter()` that is still pending. `dispose()` ends an active session, fires `onEnd`, and detaches every listener. `onEnd` fires exactly once for every session that reached `onStart`, never for one that failed or was cancelled during setup, and receives the session that ended. Readouts: `mode`, `session`, `reference`, `presenting`, `features` (a ReadonlySet of `session.enabledFeatures`, falling back to the required features; empty when not presenting), `has(feature)`, `blendMode`, `passthrough` (true for `'alpha-blend'` or `'additive'`), `frameRate`, `targetFrameRate`, `foveation`, `setFoveation(level)`, `setFrameRate(rate)`, and `update(frame)`, which returns the viewer pose.

### Per-entry session options (`0.6.0`)

- `enter(options?)` takes an `XrEntryOptions`. `framebufferScale` and `targetFrameRate` override the same session options for that entry only. `foveation` sets the level for that entry and every later one, like `setFoveation`. A framebuffer scale only takes effect when the projection layer is created, so a new scale needs a new entry.
- `targetFrameRate` is a promise for the latest frame-rate request. It resolves to the rate the session reports once the request settles, or to `null` when the device reports none or the session ended first. It rejects with the device's error when the request is refused, and nobody has to await it. Foveation is asserted again once the request settles, because the awaited request can overwrite a session-start write. Read the live rate from `frameRate`.
- `setFrameRate(rate)` requests the supported rate nearest `rate` while presenting and makes it the `targetFrameRate` request. It resolves to `null` when nothing is presenting.

## Mixed reality

For passthrough, select the environment with `enabled: false`. In an `alpha-blend` session three.js already clears to transparent, but a mounted world, or a texture or cubemap `scene.background`, still covers the camera feed, so set the background to null as well. Request each feature below as an optional (or required) feature when creating the session; without it, every helper resolves `false` or `null` and never throws. The hit-test, anchor, room-scan and depth helpers have unit tests against fake sessions and frames; their behaviour on a physical headset is not yet verified.

### Hit testing

```ts
const hits = createHitTest({ entityTypes: ['plane'], reticle: true });
scene.add(hits.reticle); // reference-space coordinates: add to the scene root
await hits.start(session, 'viewer'); // or an XRInputSource, optionally with an offset XRRay
await hits.startTransient(session); // touch input, profile defaults to 'generic-touchscreen'
hits.update(frame, referenceSpace); // each frame
const hit = hits.result('viewer'); // { position, normal, matrix, raw } | null
```

- Needs `hit-test`. `start()` for a target that already has a source replaces it. `start()` resolves `false` and cancels the late source if `stop()`, `dispose()`, a newer `start()` or session end happens while the request is pending. Session end drops all sources, and an input removed by `inputsourceschange` is stopped.
- `stop()` with no argument stops everything; `stopTransient(profile?)` stops only transient sources.
- `result(target)` returns the nearest hit from the last `update()`; the object is reused every frame, so copy it to keep it. With no argument it returns the hit the reticle shows. `normal` is the hit pose's +Y axis.
- `reticle: true` (default) builds a flat ring drawn on top (no depth test, render order `OVERLAY_RENDER_ORDER`). An `Object3D` you pass is posed through position and quaternion and is not disposed. `false` gives a hidden empty group. The reticle hides when there is no hit.

### Anchors

```ts
const anchors = createAnchors({
  storage: {
    load: () => JSON.parse(localStorage.getItem('anchors') ?? '[]'),
    save: (uuids) => localStorage.setItem('anchors', JSON.stringify(uuids)),
  },
});
// inside the XR frame callback:
await anchors.attach(object, frame, { matrix }, referenceSpace, {
  persist: true,
});
await anchors.attach(object, frame, hitTestResult, referenceSpace);
// next session:
await anchors.restoreAll(session, (uuid) => objectsByUuid.get(uuid) ?? null);
anchors.update(frame, referenceSpace); // each frame
```

- Needs `anchors`. Call `attach()` synchronously inside the frame callback that produced `frame`: it creates the anchor before its first `await`. It resolves `null` when anchors are unsupported, the request fails, or the object is detached or re-attached, `dispose()` runs, or the session ends first; a late anchor is deleted. Re-attaching releases the previous anchor (and its persistent handle when the uuid changes).
- `AnchorHandle` is `{ object, anchor, uuid, tracked }`. `persist: true` uses `anchor.requestPersistentHandle()` (Quest Browser) and saves the uuid to `storage`; without support the anchor still works with `uuid: null`. `persistent` reports whether the session supports `restorePersistentAnchor`.
- `restore(session, uuid, object)` and `restoreAll(session, resolve)` restore from `storage`, or from `session.persistentAnchors` without storage. A stored uuid is removed only when its restore fails and the session lists other persistent anchors but not this one.
- `update()` writes each tracked anchor's pose into its object's position and quaternion in the parent's coordinates and keeps `scale`. An anchor missing from `frame.trackedAnchors` becomes untracked and keeps its last pose.
- `detach(object)` deletes the anchor and keeps its persistent handle; `detach(object, { forget: true })` also deletes the handle and its stored uuid. `dispose()` deletes every anchor and leaves persistent handles alone.

### Room scan

```ts
const room = createRoomScan({ visualize: true }); // or { visualize: { material } }
scene.add(room.root);
room.update(frame, referenceSpace); // each frame
const floor = room.floorY(); // number | null
const hit = room.raycast(ray, { maxDistance: 5, kinds: ['wall', 'table'] });
```

- Needs `plane-detection` and/or `mesh-detection`. Options `planes` and `meshes` default to true.
- Kinds: `floor`, `wall`, `ceiling`, `table`, `couch`, `door`, `window`, `screen`, `storage`, `bed`, `global-mesh`, `other`. `classifySemanticLabel(label)` ignores case and separators (`global mesh`, `GLOBAL_MESH`); `desk` is a table, `door frame` a door, `wall face` a wall. An unlabeled plane takes its kind from `inferPlaneKind` (vertical wall, upward floor, downward ceiling) and has `inferred: true`.
- `surfaces` maps each `XRPlane` or `XRMesh` to a `RoomSurface` with `source`, `type`, `kind`, `label`, `inferred`, `matrix` (updated every frame), `polygon` or `vertices`/`indices`, `tracked`, `lastChangedTime` and `object` when visualized. Geometry rebuilds only when `lastChangedTime` changes.
- `floorY()` returns the lowest tracked `floor` plane, else the lowest upward-facing horizontal plane. `raycast(ray, options?, target?)` returns the nearest tracked hit `{ point, normal, distance, surface }` with the normal facing the ray origin; meshes use a lazily built triangle grid. Without `target` the hit object is reused.
- `surfacesOfKind(kind, target?)`, `onChange(cb)` (reports `{ added, updated, removed }` with reused arrays) and `dispose()` (a material you passed in is not disposed). `update` and `raycast` do not allocate once the room is stable.
- (`0.6.0`) `update()` returns what it read, in one reused object. `failedPoses` counts the `getPose` calls that threw. `planes` and `meshes` are `'read'`, `'skipped'` (option off, or the session lacks the feature) or `'failed'` (reading the detected set threw). A surface whose pose read threw has `poseFailed: true` for that update and is untracked, like a surface with no pose, so check `failedPoses` before mapping surfaces when a failed read should keep the previous frame's result. `surfaces` keeps first-seen order with planes before meshes, and a mesh's `vertices` and `indices` keep their identity until `lastChangedTime` changes.

### Tabletop arena surfaces (`0.5.0`)

```ts
const arena = extractArenaSurface(surface, room.floorY());
const virtualArena = createVirtualArenaSurface(1.4, 1.0, 0.82, origin, yawRadians);
```

- `extractArenaSurface(surface, floorY, options?)` turns a tracked horizontal `RoomSurface` (plane polygon or mesh XZ hull) into an `ArenaSurfaceSpec` with normalized width/depth bounds (`minWidth: 0.65`, `minDepth: 0.55`, `maxWidth: 2.4`, `maxDepth: 2.4`), elevated classification (`elevationAboveFloor > 0.25 m`), and outward-pointing `climbEdges` for both convex and non-convex polygons. Floors return `elevated: false` and `climbEdges: []`; walls and undersized shelves return `null`.
- `createVirtualArenaSurface(width, depth, elevationMeters, worldOrigin, yawRadians)` constructs a matching synthetic tabletop arena for VR or fallback MR play.

### Hand gestures and throw velocity (`0.5.0`)

```ts
const gestures = createHandGestureRecognizer();
const snap = gestures.updateFromHand(hand, frame, referenceSpace, 'right');
const ctrlSnap = gestures.updateFromController(source, frame, referenceSpace, 'right');

const velocity = createVelocityTracker();
velocity.push(snap.wristPosition, snap.wristQuaternion, timeSeconds);
const throwVel = velocity.releaseVelocity();
```

- `createHandGestureRecognizer(options?)` classifies `pinch` and `fist` with hysteresis, `pistolPoseActive` + index `triggerCurl`, `openPalmUp`, and `thumbIndexSpanActive` (`thumbTip`, `indexTip`, `thumbIndexSpanMeters`) using batched `XRFrame.fillPoses` with `getJointPose` fallback and zero per-frame heap allocations. `updateFromController(...)` emits the exact same `HandGestureSnapshot` shape for Touch controllers.
- `createVelocityTracker(options?)` maintains a fixed ring buffer of linear and shortest-arc angular velocities with zero allocations in `push()`, `current()`, and `releaseVelocity()`, rejecting duplicate timestamps and teleport spikes (`> 25 m/s`) while dropping final release-open deceleration frames.

### Depth occlusion

```ts
const depth = createDepthOcclusion(renderer, { mode: 'auto', softness: 0.03 });
depth.mask(contentRoot); // or mesh.material = depth.material(mesh.material)
const source = depth.update(frame, referenceSpace); // 'gpu' | 'cpu' | 'none', before render
```

- Request `depthSensing: { usagePreference, dataFormatPreference }` through `createXrSession`.
- `mode: 'auto'` tries `XRWebGLBinding.getDepthInformation` and falls back to `XRFrame.getDepthInformation`; `'gpu'`, `'cpu'` and `'off'` force a path. GPU supports 2D textures and texture arrays in `float32` or `luminance-alpha` (`unsigned-short` gives `'none'`). CPU supports `float32`, `luminance-alpha` and `unsigned-short`.
- `depthAt(viewIndex, u, v)` reads CPU depth in metres (top-left origin). A view whose depth is missing in a frame is cleared, never reused.
- `material(m)` returns a patched clone cached per original; `mask(root)` patches every mesh, line and points material. Opaque materials discard (hard edge), `transparent` materials fade alpha over `softness` metres, `alphaHash` materials dither. `patchDepthOcclusionShader(shader)` patches a custom pipeline.
- three r186/r187 render each eye in turn (no multiview), so each patched material binds its eye's depth in `onBeforeRender`; a perspective camera is assumed.
- three's own hard-edged depth mesh is hidden while this module has depth and shown again when it has none; `keepThreeDepthMesh: true` keeps it.
- With PortalOcclusion, apply depth occlusion last: `depth.material(portal.material(m))`.
- Unverified on a headset: the GPU path flips V and applies `normDepthBufferFromNormView`, which three's own occluder does not; window-depth to metres uses the runtime's `depthNear`/`depthFar`; with `matchDepthView: false` the lookup is approximate.

### Acquired depth views (`0.6.0`)

`depth.views` is the depth the last `update()` acquired, indexed like the frame's views, for an app that occludes with its own shader. It needs no patched material: `update()` still reads the depth and hides three's depth mesh. Each `DepthViewState` is valid until the next `update()` and reads as source `'none'` once its eye loses depth. The array is empty without a viewer pose, including while the mode is `'off'`.

- `source` is `'gpu'`, `'cpu'` or `'none'`. `texture` is the texture the patched shader binds: a `THREE.ExternalTexture` for `'gpu'`, a `THREE.DataTexture` (red, float) for `'cpu'`, null for `'none'`.
- `array` and `layer` say whether `texture` is a texture array and which layer to sample.
- `uv` converts a normalized view UV to a normalized depth UV. Both start at the top left, while clip space starts at the bottom left, so flip `y` first.
- Decoding follows the patched shader. `'cpu'` data is already in metres: `meters` holds it row-major from the top left, `rawToMeters` is 1 and `near` and `far` are 0. `'gpu'` data is raw: multiply by `rawToMeters` when `near` is 0, otherwise unproject with `near` and `far`. `packed` is true when the raw value sits in the red and alpha channels (`luminance-alpha`).
- `width` and `height` are the depth image size.
- `setMode(mode)` changes the requested mode during a session. Acquisition stops or resumes at the next `update()`.

## Shared helpers

`disposeObjectTree(root, extraTextures?)` disposes every geometry, material and texture under `root` once, including ShaderMaterial uniform textures and instanced meshes; the caller detaches `root`. `@par/xr-workspace/environments/procedural` exports `seededRandom(seed)`, `smoothstep(edge0, edge1, value)` (GLSL argument order, unlike `THREE.MathUtils.smoothstep`), `bakeShade(geometry, base, shade)` and `mergeOwned(parts, name)`. `createStarSpriteTexture({ size = 32, exponent = 1.6, gain = 1 })` builds the soft star sprite.

## Migrating from 0.3

- `XrSession.dispose()` now ends an active session and fires `onEnd` once. `onEnd` fires only for sessions that reached `onStart`. `exit()` during a pending `enter()` cancels it. `XrSession` gains `mode`, `features`, `has()`, `blendMode`, `passthrough` and `frameRate`.
- Widget close controls use `inputAction: 'widgetControl'` with `userData.widgetControl = 'close'` instead of `inputAction: 'closeWidget'`; route them to `activate` and remove the widget in `onClose`. `createClockWidget` and `createTimerWidget` take an options object with `onClose`.
- `userData.labelBackgroundTexture` is `null` for labels without a backplate. `updateScalableLabel` re-applies the stored label colour; use `setScalableLabelColor` instead of writing `labelTextObject.color`.
- `keepAbove` raises a Mesh root and its ungrouped descendants, and forgets removed subtrees.
- `createStickRadialNavigation().update()` keeps a click latch per controller and only the owner steers. The XR radial menu highlight shows only the owner's choice.
- `setHandFlash` uses `themeBase + 2.5 × flash` on both hands (the cartoon hand's full flash is brighter than before) and flashes the standard hand's wrist caps.
- `applyArmPulse` and `applyArmNearFade` compose; `applyArmNearFade(m, false)` removes only the fade.
- `createHandContact` no longer presses keys detached from the keyboard root.
- Each built-in world interface requires `setAccent`; `ENVIRONMENT_LOADERS` lives in `environments/loaders.ts` (still re-exported). The controller builds a new world before releasing the old one.
- `PortalOcclusion` honours hidden ancestors and builds fresh variants after `dispose()`.
