# par-term emu core 0.100.4 review

Mux XR reviewed the official v0.100.4 release at commit `4013dc051f17805b8c43aecd6551076ee9c5a8e9`, one patch release after the 0.100.3 pin (11 commits, published December 20, 2026, 3:41 PM PST).

## Artifact and protocol verification

- Mux archive SHA-256: `4425c848ce53f554446c982d94e787f51fac106bdb379ec069ce68049e5a5a2f`, matching the release checksum file.
- Streamer SHA-256: `5436f4d74b8ae3de0beab81a654c83302e5f43d692b3ed747ebe3be7dbe28280`, matching the release sidecar.
- Both detached minisign signatures verify with the upstream pinned public key `7D5A457F1AB85B55`. Both extracted Apple executables pass `codesign --verify --strict`.
- The generated `terminal_pb.ts` at the release tag is byte-identical to the vendored binding: SHA-256 `e9eeb0d58e96c4310b922ba858485b87503dde456ab59952e920c7b08581a643`, unchanged since v0.100.1. No vendored file changed and no client protocol change is required.

Sources: [v0.100.4 release](https://github.com/paulrobello/par-term-emu-core-rust/releases/tag/v0.100.4), [tagged changelog](https://github.com/paulrobello/par-term-emu-core-rust/blob/v0.100.4/CHANGELOG.md), and [signature check script](https://github.com/paulrobello/par-term-emu-core-rust/blob/v0.100.4/scripts/check-release-signatures.sh).

## What changed

- **The ST-016 handshake checks now also run on the `--enable-http` axum routes, closing [the gap the 0.100.3 review filed](core-0.100.3-review.md#known-upstream-gap) (upstream card `01a291b5`).** A WebSocket request to the TLS listener that Mux XR always serves now needs a valid 16-byte `Sec-WebSocket-Key`, version 13 and a `Host` header; each violation is refused with 400 before the upgrade, where the 0.100.3 streamer still upgraded with 101 on a bad key and a missing `Host`. Mux XR was never affected — a browser WebSocket always sends all three — so this is hardening of the served surface, not a client change.
- **Damage-only streaming updates are preserved and ranges merge in place (`src/streaming/session.rs`).** A joining viewer's snapshot-to-stream handoff keeps its continuity guarantees; verified again by the mid-flood join probe below.
- **Reflowed cursors keep their text and edited cells move in place (`src/grid/scroll.rs`, `src/grid/edit.rs`, `src/cell.rs`).** Client-visible through resize and edit behavior; the binding did not change.
- **The Linux release binaries are zigbuilt against the glibc 2.17 floor (upstream card `01a27774`)**, removing the `GLIBC_2.39` loader warning on older distributions. The macOS arm64 assets Mux XR pins are unchanged in provenance; their hashes are new only because the release was rebuilt.
- **Daemon changes (`crates/par-mux`):** the attach picker's shortcuts and hints align, per-cell paint allocations are gone, `--stop` reaches the signal fallback when an at-capacity daemon already closed, and secret-shaped env assignments are redacted in the `PTY_SPAWN` log line.
- The rest is dependency refresh, release-process hardening and tests. No flag, protocol or binding change against 0.100.3.

## Compatibility boundaries

- No flag was added or removed. The streamer's `--help` and the daemon's `--help` are unchanged from 0.100.3 apart from the binary's name in the usage line.
- **Session ids Mux XR sends.** `pane-N` attaches to that pane, one marker per pane verified. A numeric id with no such pane (`pane-99`) opens and is then dropped without a server message, exactly as on 0.100.1 and 0.100.3; the surface marks the pane disconnected and retries with backoff. An id outside `[A-Za-z0-9_-]{1,64}` is logged at ERROR and replaced by the daemon's first pane; Mux XR never sends one because it converts `%N` to `pane-N`.
- **Handshake.** The 400-on-violation behavior now covers both listeners; browsers always send a valid handshake.
- **The streamer can rotate before the daemon.** A 0.100.4 streamer on a private 0.100.3 daemon passed the same checks. The served default daemon reports `0.100.3+a4508fb8`, which changed no control protocol against 0.100.4.
- OSC 8 hyperlinks on screen still reach a joining viewer's `Connected.initial_screen` (two link sequences observed for a pane holding one labeled link), as introduced in 0.100.3.

## Qualification

Verified December 20, 2026 (America/Los_Angeles), on a 16-core Apple M4 Max Mac whose 1-minute load average ranged 24–218 across the window (recorded per run below; a second session was working the same host):

- **The app against the pinned pair.** `make real-app-check` passed twice against a private 0.100.4 daemon and streamer pair started with `--allow-unauthenticated --read-write` (host load 218 during both): the app attached both panes, the metadata probe created no viewer session, both markers echoed, explicit resize round-tripped, no errors. A third pass against the mixed pair the LAN preview runs after a streamer-only rotation — a 0.100.4 streamer on a private 0.100.3 daemon, load 111 — had the same result. Details are in the [verification record](verification.md#core-01004-real-streamer-integration-2026-12-20).
- **The handshake fix, against the control.** On the 0.100.4 TLS listener (`--enable-http`, the served flag set), a bad `Sec-WebSocket-Key`, a missing key, version 12, a missing version and a missing `Host` were each refused with 400; a valid handshake upgraded with 101. The 0.100.3 streamer run side by side as control still upgraded with 101 on a bad key and a missing `Host` (its version checks already returned 400).
- **The served flag set** (TLS, API key file, key in query, one allowed origin, 64 sessions, read-write): static files over TLS answered 200, a websocket without the key was refused 401, a key from an unlisted origin 403, and a key from the listed origin upgraded the metadata socket and a pane socket with 101; no Origin header (non-browser client) also upgrades. A symlink out of the web root answered 404 and a regular static file 200 — all identical to 0.100.3.
- **Terminal creation.** `make pane-create-check` passed `created` (streamer with `--allow-pane-create --read-write`, run twice), `disabled` and `read_only` against the pinned pair.
- **A join during a flood stays continuous.** A pane wrote 150,000 seven-digit numbers, nine to a line, and a viewer joined 78–155 ms after the output began. Across three batches on the pinned pair (15 joins at load 68–113), 14 of 15 joins received every number exactly once in order; one join at load 113 with 90,207 numbers already on screen received 141,612 and lost 8,388. The 0.100.3 streamer run as control on the same daemon recorded 5 of 5 clean at load 92. On the mixed pair (0.100.4 streamer, 0.100.3 daemon) all five joins were clean at load 24–68. The single loss sits in the same class as the load-storm drop the [0.100.3 review](core-0.100.3-review.md#qualification) recorded (one join in about 200 near load 180); it did not recur in 14 further joins under load down to 24, and no streamer or daemon warning was logged at the time.
- **Repeated attaches.** See the [verification record](verification.md#core-01004-real-streamer-integration-2026-12-20) for the 90-join storm result.
- `make checkall-ci` passed once in the worktree at the new pin (load 45–178 during the run; the gate has no timing-sensitive leg): protocol hash, Biome (630 files), strict TypeScript, Vitest (204 files, 2560 passed, 1 skipped), production build, bundle budget (entry 744,955 B of 770,000 B, unchanged from 0.100.3), observatory assets, Gitleaks (no leaks) and the high-severity dependency audit (184 packages, the documented picomatch ignore still pending 4.0.8).
- Not verified: a websocket from the Quest and typing in the headset. Physical Quest acceptance was not performed.

## One unexplained transient on the private pair

For 11 minutes (5:33:39–5:44 PM PST) the three shell panes of the private 0.100.4 daemon held no live child process; their screens were empty and `pane_pid`/`pane_current_command` came back blank, while the daemon and all five streamers kept running. The streamer pane logged `Session pane-1 broadcaster may be stalled (37s since last broadcast)` at the start of the window. `respawn-pane` restored the shells, and everything after — floods, pane creates, 90 attaches — ran on the respawned panes without a repeat. The window began while `pane-create-check` ran against the pair and the host was at load 100–218, but re-running the `created` case against a live shell did not reproduce it, so this record does not attribute it to the release. Filed as an observation, not a finding.

## Local installation

The pristine release binaries are staged in this checkout's gitignored `.local/bin`: `streamer-candidate-0.100.4` and `mux-core-0.100.4`, plus the unversioned `streamer-candidate`/`mux-core` refreshed to 0.100.4 by rename; the previous release stays as `*-0.100.3-prev` beside them, since no process runs from the bare names.

At the owner's standing direction (serve each verified build without asking) the served LAN streamer is rotated to `streamer-candidate-0.100.4` after merge, by respawning its pane with the same command and only the binary path changed; the rotation record lands in the [verification record](verification.md#core-01004-real-streamer-integration-2026-12-20). The default daemon stays at 0.100.3. Rolling back means respawning that pane on `streamer-candidate-0.100.3-prev`.
