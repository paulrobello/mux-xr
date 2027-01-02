# Mux XR architecture

Mux XR is a browser client for par-mux. The browser owns presentation, input selection, and device-local state. The par-mux daemon owns sessions, panes, shell processes, and pseudoterminal (PTY) grids. The mux-enabled par-term-streamer bridges the browser and daemon. An optional macOS companion serves local features such as dictation and clipboard pairing.

## Table of contents

- [System boundaries](#system-boundaries)
- [Workspace and presentation](#workspace-and-presentation)
- [Streamer and terminal lifecycle](#streamer-and-terminal-lifecycle)
- [Terminal rendering](#terminal-rendering)
- [Persistence and updates](#persistence-and-updates)
- [Optional host service](#optional-host-service)

## System boundaries

```mermaid
flowchart LR
    DOM["Browser UI and flat terminals"] <--> App["Workspace controller"]
    XR["Three.js preview and WebXR scene"] <--> App
    App <--> Local["Browser storage"]
    App <-->|"Hierarchy and agent roster"| Core["par-term-streamer"]
    App --> Surfaces["Terminal surfaces"]
    XR -->|"Whole-window panels"| Surfaces
    Surfaces <-->|"Viewer stream per live surface"| Core
    App <-->|"HTTPS and secure WebSocket host features"| Host["Optional macOS host service"]
    Core <--> Mux["par-mux daemon and PTYs"]

    class App primary
    classDef primary fill:#e65100,stroke:#ff9800,stroke-width:3px,color:#ffffff
```

## Workspace and presentation

[main.ts](../src/main.ts) mounts [createApp](../src/app.ts), which wires up the presenters, the streamer endpoint and the active input target. The [pane controller](../src/workspace/pane-controller.ts) owns the hierarchy snapshot and the map of attached terminal surfaces. The [shared contracts](../src/contracts.ts) define workspace actions and terminal surfaces. Selecting a pane attaches its surface on demand, updates the active target, and synchronizes both presenters.

- [Browser UI](../src/ui/index.ts) renders the hierarchy, settings, and input drawer. [Desktop panels](../src/desktop/panels.ts) display flat terminal canvases. The 3D preview adds spatial interaction while keeping input in the browser drawer.
- [XR entry](../src/xr/entry.ts) coordinates session startup and browser activation. The [Three.js scene](../src/xr/scene.ts) owns workspace composition, rendering, and cleanup. It injects dependencies into the stateful [XR controllers](../src/xr/controllers) for arming, clipboard pairing, hierarchy touch, hand input, terminal panel registration, named layouts, and session input routing. [SceneContext](../src/xr/scene-context.ts) is the interface between the scene and its input panel modules. Virtual reality (VR) uses an immersive VR session. Full passthrough and Desk Window use immersive augmented reality (AR). Desk Window requires alpha blending and reveals passthrough within its frame.
- The [terminal panel controller](../src/xr/controllers/terminal-panels.ts) registers individual spatial panels and advances their entrance fades. The scene also ticks the [panel motion registry](../src/xr/controllers/panel-motion.ts), which owns transform tweens such as [named layout restores](../src/xr/controllers/named-layouts.ts). The [named layout store](../src/stores/named-layouts-store.ts) saves layouts per server in browser storage.
- [Keyboard routing](../src/keyboard-router.ts) and [quick commands](../src/quick-commands.ts) use the same target selection as the UI. [Dictation](../src/speech-input.ts) captures the target when recording starts and requires explicit insertion of the reviewed transcript. Changing the target clears keyboard modifiers and cancels pane-bound dictation. Gaze-based keyboard targeting is opt-in and independent of gaze-based rendering.

The [XR hierarchy navigator](../src/xr/hierarchy-navigator.ts) can open a split window as one grabbable panel when the daemon supplies pane geometry. [Window layout](../src/xr/window-layout.ts) maps pane cell offsets and grid sizes to panel rectangles. The [composite panel controller](../src/xr/controllers/composite-window-panels.ts) reuses surfaces from already-open individual panels and creates its own viewer surfaces for other panes. Selecting a subpane routes spatial keyboard input to its surface. Closing a composite disposes its own viewer surfaces, not the shared ones.

The private [XR Workspace package](../packages/xr-workspace/README.md) owns reusable environments, tracked hand visuals, spatial menus, clock, timer, sticky note, picture, and performance widgets, and both 3D keyboard styles. Mux XR adapts these components to its session, input targets, and device settings. The app imports the public `@par/xr-workspace` entry and the `keyboard-types`, `weather`, `hangar-deck-layout`, and `environments/*` subpaths. The package's [`stage-assets`](../packages/xr-workspace/stage-assets.ts) export is build-time tooling, not a browser import.

## Streamer and terminal lifecycle

The [hierarchy client](../src/workspace/hierarchy.ts) opens `/ws?metadata=1`, requests the tree, and receives hierarchy snapshots and agent roster updates. It normalizes workspace → session → window → pane data for both presenters. Metadata browsing is independent of terminal viewer connections.

Each [terminal surface](../src/terminal/surface.ts) opens a viewer connection at `/ws?session=pane-<id>`, decoding 0.105.0 inline-image frames into a screen-aware store that the painter composites onto the shared canvas. The [protocol adapter](../src/terminal/protocol.ts) uses the [vendored protobuf binding](../src/terminal/vendor/terminal_pb.ts) and a compression flag for raw or zlib payloads, with a 9 MiB bound. [core-release.json](../core-release.json) records the upstream revision and artifact hashes. The [core 0.108.0 review](core-0.108.0-review.md) records compatibility evidence for that pin.

The streamer supplies terminal state and dimensions at attach, then sends output, updates, and process lifecycle events. The surface uses xterm.js to maintain the terminal model and supplies its canvas, status, and input methods to both presenters. Connection status and [process state](../src/terminal/lifecycle.ts) are separate. For example, an exited shell can still have an attached viewer.

The surface rejects input when disconnected and reconnects after transient loss without replaying unsent input. Manual disconnect retains the view and stops retries. Closing the view disposes its browser surface and socket. Explicit grid Apply sends a resize and adopts the server's reported dimensions. An explicit **New terminal** action uses the [pane-create client](../src/workspace/pane-create.ts). The streamer must permit creation, and the client reconciles the hierarchy before allowing a retry after an ambiguous result.

## Terminal rendering

The [canvas painter](../src/terminal/painter.ts) compares visible cells and repaints changed rows, including cursor damage. When the streamer sends cell-border snapshots or row updates, the terminal surface applies them to its [border state](../src/terminal/cell-borders.ts) and invalidates the affected rows. The painter draws the borders into the same canvas as the terminal text. Desktop shows this canvas directly. The standard spatial renderer maps it onto a flat or curved mesh. The [texture updater](../src/xr/terminal-texture.ts) uses changed strips for eligible updates and falls back to a full upload when needed.

After the pane settles in immersive VR Focus, the [Focus renderer](../src/xr/focus-quad-layer.ts) uses one native WebXR quad or cylinder layer, selected by the effective warp. The projection layer opens a transparent region over the terminal grid while drawing the frame, scroll strips, and foreground scene geometry. Focus keeps the source canvas at full raster quality. The renderer uploads it to an owned GPU texture when its revision or staging dimensions change, then copies the complete image into the compositor's current buffer every XR frame. This handles rotating or reused buffer handles. If the layer is unavailable, the terminal mesh draws the grid. Desktop preview, passthrough, and other panes use mesh rendering.

[Distance-based detail](../src/xr/terminal-lod.ts) reduces raster resolution and paint cadence for distant panes. The looked-at pane returns to full quality. Hidden panes keep parsing output, and desktop views return to full raster quality. The [terminal material](../src/xr/terminal-material.ts) owns sampling and glass treatment. The PTY grid, input target, and native UI labels stay independent of those rendering choices.

[XR labels](../packages/xr-workspace/src/labels.ts) use self-hosted Noto fonts through Troika SDF, with main-thread typesetting under the streamer's CSP. The [widget registry](../src/xr/widget-registry.ts) defines widget types and default placement. The [environment manager](../src/environment.ts) loads and disposes scene backgrounds.

## Persistence and updates

- The [settings store](../src/settings/store.ts) validates and persists device preferences, and both the browser UI and the XR scene read and change them through it. [Open views](../src/workspace/open-views.ts) save the selected pane and open views per streamer. On reconnect or reload, saved pane identities resolve against the live hierarchy before attaching.
- [Quick commands](../src/quick-commands.ts), [pane appearance](../src/stores/terminal-warp-store.ts), [input panel poses](../src/stores/ui-poses.ts), and [widget poses](../src/xr/widget-poses.ts) have their own local stores. Focus is temporary unless the user explicitly keeps the pane's placement.
- The [picture controller](../src/workspace/pictures.ts) owns the common browser/XR loading path. [Picture storage](../src/pictures/picture-store.ts) keeps current frames and Recent images in separate IndexedDB stores. [HEIF decode](../src/pictures/heif-decode.ts) uses a worker. Optional [depth estimation](../src/server/depth-estimator.ts) runs on the Mac, while the [picture frame](../src/xr/picture-frame.ts) renders depth and stereo views.

Vite builds the static frontend into `dist/`. The [build plugin](../scripts/build-version.ts) embeds a fingerprint and emits `version.json` from bundle and public assets. The [update checker](../src/update-check.ts) polls the same origin. A changed build can reload the desktop automatically. In immersion the user confirms the reload, and the [reload helper](../src/reload.ts) ends the XR session before navigating. The streamer and remote shells continue running.

## Optional host service

[scripts/dictation-server.ts](../scripts/dictation-server.ts) starts an HTTPS service, conventionally on port 4242. Its [route dispatcher](../src/server/host-service.ts) handles local Whisper dictation and the optional companion features. Terminal streams stay on the streamer even when the companion is running.

| Feature              | Host boundary                                                                                                                                                           |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dictation            | The browser records bounded audio. `/dictate` checks the frontend origin and runs local FFmpeg and Whisper.                                                             |
| Clipboard and toasts | `/clipboard` accesses the logged-in user's pasteboard. Paired headsets subscribe to `/toasts`. Programs post to `/toast` with a bearer secret.                          |
| Pictures             | Opt-in `/picture-fetch` fetches public image URLs with bounded transfers. Opt-in `/picture-depth` estimates depth for uploaded images.                                  |
| Host widgets         | `/host-stats` reports load. Optional repo, kanban, booking, service-health, and mesh feeds return limited read-only summaries. `/weather` supplies the US ZIP forecast. |

Paired WebSocket routes use the clipboard pairing secret with route-specific challenge-response. Credentials for upstream services stay on the host. The [host setup guide](HOST-SETUP.md) covers available flags, TLS, and the launchd modes.

See [Testing](TESTING.md) for the distinction between browser fixtures, private real-streamer checks, and Quest acceptance.
