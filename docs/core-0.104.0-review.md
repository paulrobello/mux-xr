# par-term emu core 0.104.0 review

Mux XR reviewed the official v0.104.0 release at commit `40cde7f59fcb04dd309805da833fb7a61ac0a930`, three minor releases after the 0.100.4 pin (0.101.0, 0.102.0, 0.103.0 and 0.104.0, published December 27, 2026, 7:38 AM PST).

## Artifact and protocol verification

- Mux archive SHA-256: `56593818b8be3a4ad40d9324504258e00a8f8a25871901bebcb4b5175bd8c1ef`, matching the release checksum file.
- Streamer SHA-256: `41a6e24a1fe7c47924c54309c5c89ce69725c2e66f80dc783d5a21760362db70`, matching the release sidecar.
- Both detached minisign signatures verify with the upstream pinned public key `7D5A457F1AB85B55`. Both extracted Apple executables pass `codesign --verify --strict`.
- The generated `terminal_pb.ts` at the release tag is SHA-256 `7d1ea02ae0d845538d0de80183ae1dab6e8158ae30819d26e246db5b42362257`. It differs from the vendored 0.100.4 binding (`e9eeb0d5…`), so the vendored file was replaced. The delta is purely additive optional fields — `dropCellSupported` on `Connected` and `dropCol`/`dropRow` on `UploadCommit` (introduced in 0.102.0) — so the wire stays compatible; `make protocol-check` passes against the new pin.
- The vendored `cell-border-geometry.ts` and `cell-border-grid.ts` are byte-identical to the tag. No other vendored file changed.

Sources: [v0.104.0 release](https://github.com/paulrobello/par-term-emu-core-rust/releases/tag/v0.104.0), [tagged changelog](https://github.com/paulrobello/par-term-emu-core-rust/blob/v0.104.0/CHANGELOG.md), and [signature check script](https://github.com/paulrobello/par-term-emu-core-rust/blob/v0.104.0/scripts/check-release-signatures.sh).

## What changed

- **`error` messages are no longer always fatal, and `input_dropped` exists.** A session whose child is not reading stdin queues input up to 4 MiB; past that the streamer drops the message and sends the sending viewer an `error` with code `input_dropped`, at most one per second, with the connection kept open (docs/STREAMING.md, "Input Drops"). Before this pin the mux-xr surface stopped the stream for every `error`. The surface now treats `input_dropped` as non-fatal: the text is shown in the pane's error slot for 8 seconds and the stream, socket and later input continue. Every other code still stops the stream as before. Both paths have unit tests (the non-fatal test fails against the pre-pin code).
- **The streamer rate-limits viewer input to 1 MiB/s with a 2 MiB burst by default** (unrelated to `input_dropped`; observed live while probing, and confirmed in the 0.104.0 CLI defaults). A burst over the rate is dropped silently with only a streamer log line.
- **Oversize single messages are dropped silently.** One `Input` over 64 KiB or one `Paste` over 256 KiB is discarded with no client-visible error (unchanged from 0.100.4; caps in `src/streaming/server/mod.rs`). Mux XR sends pastes unchunked, so a single paste over 256 KiB vanishes without feedback. Filed as backlog card "Chunk or refuse pastes over the streamer's 256 KiB payload cap".
- **Terminal-model changes that do not reach the viewer wire:** scrolls, inserted and deleted lines or characters fill new cells with the current SGR background instead of the default background, RIS and reset restore default tab stops, DECSTR leaves the cursor in place, modes 47/1047 share one cursor, and the semantic snapshot's scrollback order changed. All of these are core-side model behavior; the viewer path still carries raw PTY bytes that the client's own emulator (xterm.js) interprets, so none of them change what mux-xr renders or sends.
- **Security and robustness hardening:** idle HTTP connections close after 10 s, the loopback Host guard covers HTTP/2, program output holds the terminal lock for far less time (REP, Sixel), `export_html` links only http/https/mailto, SVG screenshots omit concealed text, and the web terminal clamps huge repeat, scroll and tab counts. A server shutdown closes viewers with WebSocket status 1001, and a slow reading viewer is no longer dropped by the keepalive.
- Rust-only breaking changes (exhaustive-match arms, Windows `LocalStream` type, PTY spawn failures for bad interpreters or oversized argv) do not concern this TypeScript client. The C ABI stays 9 and the streaming protocol is unchanged since 0.102.0.

## Compatibility boundaries

- No flag was added or removed in a way mux-xr uses. The streamer still refuses `--allowed-origins '*'` with `--enable-http` (0.104.0) and entries that name no host; the documented `--allowed-origins` value naming a host stays valid, and the served flag set keeps working unchanged.
- **Session ids Mux XR sends.** `pane-N` with an existing pane attaches to that pane; one marker per pane verified. A numeric id with no such pane (`pane-99`) still opens and is then dropped without a server message; the surface marks the pane disconnected as before.
- **The streamer can rotate before the daemon.** A 0.104.0 streamer on a private 0.100.3 daemon passed the same checks as the full 0.104.0 pair. The served default daemon reports 0.100.3, which changed no control protocol against the 0.104.0 streamer.

## Verification

- **The app against the pinned pair.** `make real-app-check` passed against a private 0.104.0 daemon and streamer pair started with `--allow-unauthenticated --read-write` (host load 21–30): the app attached both panes, ran the marker commands, and the explicit 100×30 grid resize was observed on the wire and restored afterwards, with zero unexpected resize messages and no errors.
- **The app against the mixed pair.** `make real-app-check` passed again against a 0.104.0 streamer on a private 0.100.3 daemon — the shape the LAN preview runs after a streamer-only rotation — with no errors.
- **A join during a flood stays continuous.** A pane wrote 150,000 seven-digit numbers, nine to a line, and a viewer joined 66–118 ms after the output began. All five joins on the mixed pair reproduced every number exactly once, in order, and saw the end marker. The 0.100.4 control pair passed the same probe 5/5, so the behavior is unchanged from the previous pin. (One earlier attempt produced meaningless results because the flood script was missing at the probed path; rerun after staging it.)
- **Repeated attaches.** 180 joins over two panes in the join storm all received `connected` — p50 66 ms, p95 75 ms, max 119 ms — at a 1-minute host load of 14.7.
- **The non-fatal error path on the wire.** An oversized-input probe (8×1 MiB, then 6 MiB at 600 KiB/s against a pane whose child was not reading) never received `input_dropped`: the per-message caps and the input rate limit rejected the excess first, and the pane's tty absorbed the accepted bytes once its shell read again. The upstream server's own tests cover the emission, and the client side is covered by the new unit tests, so the client handles the message correctly whenever the streamer does send it. No decode failures or other errors appeared on any probe connection.
- `make checkall-ci` passed once in the worktree at the new pin (protocol hash, Biome, strict TypeScript, Vitest 205 files / 2566 passed + 1 skipped, production build, observatory asset checks, bundle budget entry 750,159 B against the 770,000 B limit, Gitleaks, and the high-severity dependency audit).

## Deployment

The pristine release binaries are staged in this checkout's gitignored `.local/bin`: `streamer-candidate-0.104.0` and `mux-core-0.104.0`, plus the unversioned `streamer-candidate`/`mux-core` refreshed to 0.104.0 by rename; the prior releases stay under their versioned names. The core-pin gates (hash, minisign, codesign) all passed before staging.

At the owner's standing direction the served LAN streamer rotated to `streamer-candidate-0.104.0` after the merge, on December 27, 2026 at 8:16 AM PST. The rotation found the LAN streamer down — the host rebooted after the December 20 rotation and the detached streamer did not come back — so it was a fresh start from the recorded launch arguments (`streamer-launch-args.json`) with only the binary path changed. Afterwards it logged `Version: 0.104.0`, answered static requests with 200 on the LAN address (192.168.1.207:4240), served a `version.json` build id matching the merged `dist`, refused a websocket without the API key with 401, and negotiated TLS 1.3. The default daemon stays on 0.100.3; no daemon restart was needed.
