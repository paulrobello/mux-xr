# par-term emu core 0.108.0 review

Mux XR reviewed the official v0.108.0 release at commit `cd3f5e681008c15854aca2eb9544f6bb494bd1ea`, four minor releases after the 0.104.0 pin (0.105.0 through 0.108.0, published December 27, 2026 to January 2, 2027).

## Artifact and protocol verification

- Mux archive SHA-256: `1ecabd35a70ce776d98adc3d42fdc3edc65200bb2fc9e7906e2857e79fd572b8`. Streamer SHA-256: `96c9908540a541525dc0a16d4edee3f50005f67fa12de89d8ae1624c9dcb1d7f`. Both match the digests the release card records from GitHub, reconfirmed by hashing the downloads.
- Both detached minisign signatures verify with the upstream pinned public key `7D5A457F1AB85B55`. Both extracted Apple executables pass `codesign --verify --strict`. `scripts/core-pin.ts` gates all of this before anything is staged.
- The generated `terminal_pb.ts` at the release tag is SHA-256 `95057d60df1077932419bc779e6bd6dc20ff369d34e14aca59377ebbf33226a3`. It differs from the vendored 0.104.0 binding (`7d1ea02a…`), so the vendored file was replaced. The delta is the 0.105.0 `InlineImage` optional `cols`/`rows`, the 0.107.0 `ScreenCleared` fields (`lines_dropped`, `screen_top_row`, `alternate`), and the 0.108.0 `ShellIntegrationEvent.cursor_col` (optional uint64, field 6); every addition keeps the wire compatible, and `make protocol-check` passes against the new pin.
- The vendored `cell-border-geometry.ts` and `cell-border-grid.ts` are byte-identical to the tag. No other vendored file changed.

Sources: [v0.108.0 release](https://github.com/paulrobello/par-term-emu-core-rust/releases/tag/v0.108.0) and its tagged changelog.

## What changed on the stream surface the client sees

- **`payload_too_large` is a client-visible non-fatal error (0.105.0).** An `Input` over 64 KiB or a `Paste` over 256 KiB is still dropped, and the sending viewer now receives an `error` with code `payload_too_large`, at most once a second for the two codes together, with the connection kept open. The surface's non-fatal notice (introduced for `input_dropped` in the 0.104.0 pin) now covers this code: the same 8-second bounded error slot while the stream continues, and every other code still stops the stream as before. Mux XR has chunked outbound text under both caps since December 27, so its own sends stay well under the limits.
- **`InlineImage` gained optional `cols`/`rows` (0.105.0)** — the cell columns and rows the picture fills; absent means drawn at its pixel size. **After a refresh reply the streamer follows with `inline_image` frames (at most 24 frames, 8 MiB) that replace the client's images.** Mux XR renders no inline images — there is no image renderer, image layer or image store in the client — so these rules have no mux-xr surface to be wrong about; the frames decode cleanly with the new binding and are ignored by the dispatch as before. Building the renderer is filed as backlog card 01a2d7b14db676b9b871d429b20389ae.
- **`ScreenCleared` gained `lines_dropped`, `screen_top_row` and `alternate` (0.107.0).** Mux XR keeps no line marks that would need renumbering; the message decodes and is ignored as before.
- **`shell_integration` gained `cursor_col` (0.108.0)** — the cursor column at the marker, beside `cursor_line`. Mux XR consumes no shell-integration events yet; the message decodes both with and without the field.
- **A session whose daemon connection is lost ends with the shutdown reason "mux connection lost" (0.106.0)** rather than "mux pane closed". The surface now shows a shutdown reason in the exited pane's error slot instead of ending silently.
- **Session ids are validated server-side (0.106.0):** an id outside 1–64 characters of A-Z a-z 0-9 _ - is refused with `session_refused` and close code 1013. Mux XR sends only `pane-<digits>`; a builder test proves every emitted session id matches the allowed form.
- **The C ABI stays at version 10; 0.108.0 changes no C export or struct layout.** The Rust-side breaking changes (tuple widths, struct fields, control-mode variants) do not reach the viewer wire, and the one client-message shape change (0.106.0's `Input` data moving from `String` to `Vec<u8>` in Rust) leaves the wire bytes unchanged.

## Compatibility boundaries

- **The streamer can rotate before the daemon.** A 0.108.0 streamer on a private 0.100.3 daemon passed the same real-app checks as the full 0.108.0 pair. The served default daemon stays at 0.100.3, which changed no control protocol against the 0.108.0 streamer.
- **Graphics opt-out is not available over the viewer socket.** 0.107.0's `set-client-graphics` is a par-mux control command with no streaming equivalent, so a viewer that renders no images still receives `inline_image` frames and must keep ignoring them (mux-xr does).

## Verification

- `make checkall-ci` green in the pin worktree: 205 test files, 2577 passed + 1 skipped; bundle entry 750,978 B of the 770,000 B budget; gitleaks clean. The dependency audit needed `ws` bumped 8.23.1 → 8.23.4 for four high advisories published after the December 27 gate (test toolchain, via happy-dom).
- `make real-app-check` passed twice: against a private 0.108.0 daemon and streamer pair, and against a 0.108.0 streamer on a private 0.100.3 daemon — the mixed shape the LAN preview runs. Both saw the marker commands, the explicit resize round-trip and an empty error list.
- The mid-flood join probe recorded 5 of 5 continuous joins on the pinned pair and 5 of 5 on a 0.104.0 control pair — 150,000 numbers each, none missing, duplicated or out of order, every join landing mid-flood and seeing the end marker. All ten runs fell inside another session's Rust build at 1-minute loads of 70–212, so continuity is proven while the join latencies are not comparable with earlier pins; the join storm was skipped for the same reason.
- The `payload_too_large` surface test fails against the pre-pin surface and passes with it. Live oversize emission was not re-probed: the 0.104.0 round showed the mux bridge's per-message caps and 1 MiB/s input rate limit reject excess before the queue budget, and upstream's own tests cover the error's emission.

## Deployment

At the owner's standing direction the LAN streamer was rotated to `streamer-candidate-0.108.0` at 10:39 AM PST on January 2, 2027: the detached process was stopped by pid and restarted from the recorded launch arguments with only the binary path changed. It logged `Version: 0.108.0`, served the merged build with its `version.json` build id matching `dist`, refused an unkeyed websocket with 401, and negotiated TLS 1.3 on the LAN address. The default daemon stays on 0.100.3.
