# par-term emu core 0.100.3 review

Mux XR reviewed the official v0.100.3 release at commit `a65fb32cf4cabf88a12f53c88e9b92e29b7f9ecd`, two patch releases after the 0.100.1 pin (37 commits; 0.100.2 published December 16, 2026, 11:46 PM PST and 0.100.3 December 19, 2026, 6:54 PM PST).

## Artifact and protocol verification

- Mux archive SHA-256: `97b84c9200a7067e82f19bf9c21b15891dea91be8d2e91b521c22fd2c5d9b301`, matching the release checksum file.
- Streamer SHA-256: `eec5aaf2e28d18496f84ec637f72f9756c108ec8c2a57df1fe348fbc5a90db34`, matching the release sidecar.
- Both detached minisign signatures verify with the upstream pinned public key `7D5A457F1AB85B55`. Both extracted Apple executables pass `codesign --verify --strict`.
- The generated `terminal_pb.ts` at the release tag is byte-identical to the vendored binding: SHA-256 `e9eeb0d58e96c4310b922ba858485b87503dde456ab59952e920c7b08581a643`. The vendored `cell-border-geometry.ts` and `cell-border-grid.ts` are byte-identical to the core's `web-terminal-frontend/lib/` copies at the tag, and nothing under `web-terminal-frontend` or `proto` changed since v0.100.1. No vendored file changed and no client protocol change is required.

Sources: [v0.100.3 release](https://github.com/paulrobello/par-term-emu-core-rust/releases/tag/v0.100.3), [tagged changelog](https://github.com/paulrobello/par-term-emu-core-rust/blob/v0.100.3/CHANGELOG.md), and [signature check script](https://github.com/paulrobello/par-term-emu-core-rust/blob/v0.100.3/scripts/check-release-signatures.sh).

## What changed

Mux XR opens each pane at `/ws?session=pane-N`, so every pane view and every reconnect is a joining viewer of the streamer's mirror session. This release changes what such a viewer receives.

- **A viewer that joins during a flood gets a continuous stream (`ff9b9596`).** The join subscribes before it snapshots, and the streamer drops the output the snapshot already holds. Before, a mid-flood join could lose or replay the lines between its initial screen and its first output frame.
- **OSC 8 hyperlinks reach a joining viewer (`d04011c5`, `25d5f888`).** The replay seed now carries the link sequences for links on screen and in the scrollback. A viewer's `Connected.initial_screen` now includes them, where 0.100.1 sent the same text unmarked. Mux XR writes that screen into xterm.js 6.0.0, which parses OSC 8 itself. Mux XR sets no `linkHandler`, so xterm's default applies: opening a link goes through the browser `confirm` dialog.
- **Streamer hardening from the adversarial round-1 remediation (`f811dd51`, `383d0ebd`, `53c38791`, `08e2301d`, `cc4d0182`, `b0ad4e71`, `d511dcfa`, `c4be93f6`, `0b9a770b`).** A listen address that cannot be bound is a fatal startup error. SIGTERM is a graceful shutdown. Over-cap connections are refused with 503 before the upgrade. The static server no longer follows symlinks out of the web root. A session id outside `[A-Za-z0-9_-]{1,64}` is logged and replaced by the default. A closed mirror returns its memory at once, auth backoff is per source, and upload chunks are bounded and owned by their connection.
- **Daemon changes (`fa147899`, `8d223e00`, `236cfce7`, `64d0a4a5`).** The trim-after-close schedule sees a burst of panes again, which closes the gap the [0.100.1 review](core-0.100.1-review.md) recorded as unreleased. Every pane carries `PAR_MUX_ENV`. One agent conversation belongs to one pane: a displaced claim stays on the roster marked superseded with its state and identity intact, which is what Mux XR's roster reads. A truncated tab label shows its full name on hover in the attach TUI.
- The rest is release-process hardening and tests. No API, protocol or FFI change against 0.100.1.

## Compatibility boundaries

- No flag was added or removed. The streamer's `--help` differs from 0.100.1 in three lines: the binary's name in the usage line, the `--mux-socket` text (it now conflicts with `--shell`, `--command`, `--macro-file`, `--preset` and the pane-geometry flags), and the `--session-idle-timeout` text (mirror sessions are not governed by it). The daemon's `--help` differs only in the binary's name.
- **Session ids Mux XR sends.** `pane-N` with an existing pane attaches to that pane. `pane-N` with no such pane opens and is then dropped without a server message, on 0.100.1 and 0.100.3 alike; the surface marks the pane disconnected and retries with backoff (500 ms doubling to 5 s). An id such as `pane-%2`, which Mux XR never sends because it converts `%N` to `pane-N`, is replaced by the daemon's first pane.
- **Handshake.** A request without `Sec-WebSocket-Key` or with a version other than 13 is refused with 400 before the upgrade, on both releases. Browsers always send both.
- **The streamer can rotate before the daemon.** A 0.100.3 streamer on a private 0.100.1 daemon passed the same checks. The served default daemon reports `0.100.2+6ceb2910`, which changed no control protocol against 0.100.1.
- Its Content-Security-Policy is identical to the 0.100.1 streamer's apart from the per-response nonce, and both negotiate TLS 1.3.

## Known upstream gap

- **The ST-016 handshake checks do not run with `--enable-http`.** The 0.100.3 changelog says the WebSocket handshake validates `Sec-WebSocket-Key`, `Host` and `Sec-WebSocket-Version`. On the release streamer started with `--enable-http`, which is how Mux XR is always served, a key that does not decode to 16 bytes and a missing or foreign `Host` header still upgrade (101), as on 0.100.1. The checks live only in the websocket-only listener's callback. Filed upstream as par-term-emu-core-rust card `01a291b5ad447183b783a999ec0d2fa3`. Mux XR is unaffected, because a browser WebSocket always sends a 16-byte key and a `Host` header.

## Qualification

Verified December 19, 2026 (America/Los_Angeles):

- **The app against the pinned pair.** `make real-app-check` passed three times against a private 0.100.3 daemon and streamer pair started with `--allow-unauthenticated --read-write`, at a 1-minute load of 37 to 49: the app attached both panes, the metadata probe created no viewer session, both markers echoed, and the check reported no errors. The third pass attached a pane that already held an OSC 8 hyperlink. A fourth pass against a 0.100.3 streamer on a private 0.100.1 daemon, at a load of 45 to 52, had the same result. Details are in the [verification record](verification.md#core-01003-real-streamer-integration-2026-12-19).
- **A join during a flood stays continuous.** A pane wrote 150,000 seven-digit numbers, nine to a line, and a viewer joined 48 to 152 ms after the output began, with 4,502 to 16,499 numbers already on screen. The initial screen followed by the output frames went through xterm.js 6.0.0. Five of five joins on the pinned pair and five of five on the mixed pair showed every number once, in order. On 0.100.1 with 0.100.1, two of five joins lost 1,118 numbers or replayed 495.
- **Repeated attaches.** Ninety of ninety joins on the pinned pair received `connected` within 132 ms (median 32 ms), at a load of 73 to 56. A 0.100.1 streamer against the same daemon joined ninety of ninety within 181 ms.
- **Terminal creation.** `make pane-create-check` passed `created` (streamer with `--allow-pane-create --read-write`), `disabled` and `read_only` against the pinned pair.
- **The served command's flag set** (TLS, API key file, key in query, one allowed origin, 64 sessions, read-write) on a loopback pair with a throwaway certificate and key: static files over TLS answered 200, a websocket without the key was refused with 401, a key from an unlisted origin with 403, and a key from the listed origin upgraded the metadata socket and a pane socket with 101.
- **The hardening changes, each on a loopback streamer.** Over `--max-clients 1` a second client was refused 503 before the upgrade. A symlink from the web root to a file outside it answered 404. A busy listen port ended startup with exit 1, naming the address and `Address already in use (os error 48)`; the 0.100.1 streamer logged the same error and stayed running. SIGTERM ended the 0.100.3 streamer in about half a second with its listener released.
- `make checkall-ci` passed three times on a 16-core Apple M4 Max Mac at a 1-minute load of 9 to 19 (the gate has no timing-sensitive leg): protocol hash, Biome (630 files), strict TypeScript, Vitest (204 files, 2560 passed, 1 skipped), production build, bundle budget, observatory assets, Gitleaks and the high-severity dependency audit (184 packages).
- **One join in about 200 was dropped.** During a host load storm (1-minute load average near 180) the private 0.100.3 daemon did not answer `pane-info` within 4.49 s, and the streamer logged the timeout and closed the socket. The next attach succeeded. A further 180 attaches and 300 control queries showed no repeat; the slowest of those 300 answered in 293 ms.
- Not verified: a websocket from the Quest and typing in the headset. Physical Quest acceptance was not performed.

## Local installation

The pristine release binaries are staged in this checkout's gitignored `.local/bin`: `streamer-candidate-0.100.3` and `mux-core-0.100.3`, plus the unversioned `streamer-candidate`/`mux-core` refreshed to 0.100.3 by rename, since no process ran from those names.

At the owner's direction the served LAN streamer was rotated to `streamer-candidate-0.100.3` on December 19, 2026 at 8:51 PM PST, by respawning its pane with the same command and only the binary path changed. The default daemon stays at 0.100.2. Rolling back means respawning that pane on `streamer-candidate-0.100.1`.
