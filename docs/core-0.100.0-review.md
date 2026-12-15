# par-term emu core 0.100.0 review

Mux XR reviewed the official v0.100.0 release at commit `e61f00c5191ebb534cea172953111754d6e2daed`, four releases after the 0.96.0 pin (207 commits; 0.97.0 on December 6, 0.98.0 on December 7, 0.99.0 on December 12 and 0.100.0 on December 14, 2026, 3:50 PM PST).

## Artifact and protocol verification

- Mux archive SHA-256: `018dd97844b734198032e1f0d7eebd61a07f7ab4380d399e38c6b0177b47b20d`, matching the release checksum file.
- Streamer SHA-256: `2d0ce2a27d04cfd1066bfc1ef13b11f5e4d5ba9383c706833a1bb8ac17cf6d54`, matching the release sidecar.
- Both detached minisign signatures verify with the upstream pinned public key `7D5A457F1AB85B55`. Both extracted Apple executables pass `codesign --verify --strict`.
- The generated `terminal_pb.ts` at the release tag is byte-identical to the vendored binding: SHA-256 `e9eeb0d58e96c4310b922ba858485b87503dde456ab59952e920c7b08581a643`. The vendored `cell-border-geometry.ts` and `cell-border-grid.ts` are byte-identical to the core's `web-terminal-frontend/lib/` copies at the tag as well. No vendored file changed and no client protocol change is required.

Sources: [v0.100.0 release](https://github.com/paulrobello/par-term-emu-core-rust/releases/tag/v0.100.0), [tagged changelog](https://github.com/paulrobello/par-term-emu-core-rust/blob/v0.100.0/CHANGELOG.md), and [signature check script](https://github.com/paulrobello/par-term-emu-core-rust/blob/v0.100.0/scripts/check-release-signatures.sh).

## Useful changes

- **Two viewers that open one new pane together no longer lose one of them (`41dd68f`).** The streamer registers a new session only after its daemon handshake. A second dial that reached it inside that gap was answered "Session not found" and its socket closed after the upgrade. The later dial now waits up to 2 seconds for the registration and joins the session. Mux XR opens every attached pane together on start and on each reconnect, and its New terminal control opens a second, short-lived stream on the anchor pane's session, so one pane can be dialed twice inside one handshake. A session the registry then refuses, because the session cap was reached in between, is torn down instead of staying registered nowhere and failing every later dial.
- **A width change keeps the cursor on its own text (`744d49f`).** On a width change in the default resize mode the visible screen was rewrapped while the cursor kept its old row, so a shell that redraws its prompt in place after the resize (bash on SIGWINCH) wrote over the line above the prompt, or on a widening redrew the prompt below the old one. The cursor and the saved cursor now follow their lines. Pane terminals run the default mode unless the daemon is started with `--xterm-resize-reflow`, which stays off by default. Mux XR sends a grid resize only on **Apply**, so this is what its pane shows after an Apply that changes the width. Height-only and alternate-screen resizes are unchanged.
- **Working agents stop reading as stalled (`a391a76`, `1a881a1a`).** `stalled` is set only once output, hook reports and progress have all been silent for five minutes. Progress now covers a headless worker's growing transcript, a process tree burning CPU and a long model turn waiting on an open API request. Mux XR's agent board prints a `stalled` label and sorts those rows first, so fewer working agents will be moved to the front. The roster message is unchanged.
- **An image takes its real rows (`3f3e17b`, `efb35b3`).** A pane terminal's cell dimensions now match the 10 by 20 pixel default its PTY advertises, so the cursor advance after a Sixel image agrees with the pane program: a 120-pixel image advances six rows instead of about sixty. A Sixel image also parks the cursor on its last occupied row. A pane that prints such an image no longer pushes roughly ten times too many rows through the grid Mux XR displays. Not exercised by Mux XR's checks.
- **Cells keep their text verbatim (`ca946d7`).** With the default setting, a decomposed `é` stays decomposed in its cell and a Hangul syllable written as jamo keeps its vowel and final in the leading consonant's cell, where a zero-width jamo cell used to vanish from captures. Korean text typed as jamo in a pane therefore reaches the stream intact.

The rest of the four releases does not change Mux XR's path:

- The 0.100.0 round-2 adversarial remediation is par-mux client and daemon hardening: replies delivered before a control connection closes, `-t` targets with control characters refused, bounded `--stop` and `--restart`, state-file validation on restore, hook-frame and argument validation, and owner-only file modes for plugin installs. Mux XR's app reaches the daemon only through the streamer.
- The 0.99.0 daemon work on idle cost (no fixed-timer wakeups, smaller per-connection stacks, panes reaped when their child exits, memory returned after panes close) and its opt-in `scrollback-lines` and `scrollback-budget-cells` settings change no default Mux XR depends on.
- The 0.99.0 attach-client fixes (border colors, the scrollbar thumb color, tab naming, the side panel lists, the `boxes` border style) are the terminal UI client, which Mux XR does not use.
- In the mux streamer itself the changes are the dial join above, a TLS configuration that names its crypto provider explicitly (`src/streaming/config.rs`), and tests. Its `--help` output is identical to 0.96.0 apart from the binary's name in the usage line.

## Compatibility boundaries

- A dial that loses the race to a new session can now wait up to 2 seconds before it fails, where it failed at once. The Mux XR surface retries a closed socket with backoff (500 ms doubling to a 5 s cap).
- Refused connections are now documented (`docs/STREAMING.md`, "Refused connections"). The origin policy and the API key answer before the upgrade as HTTP errors. A session the streamer cannot serve, such as an unknown pane id or a full session cap, upgrades and is then dropped without a close frame, so the client sees a socket that opens and closes at once (close code 1006). The same retry covers it. Seen on the loopback pair below with an unknown pane id.
- No protocol, auth, origin, flag or policy change affects Mux XR. The binding is byte-identical. The 0.100.0 streamer accepts every flag the served 0.96.0 command uses and adds none. Its Content-Security-Policy is identical to the served 0.96.0 streamer's apart from the per-response nonce, and both negotiate TLS 1.3. The read-only default from 0.92.0 stands, so the private-pair recipe and the served command both need `--read-write` for typing.

## Known upstream gap

None new on Mux XR's path.

## Qualification

Verified December 14, 2026 (America/Los_Angeles):

- `make real-app-check` passed twice against a private 0.100.0 daemon and streamer pair started with `--allow-unauthenticated --read-write`, at a 1-minute load of 17 to 19: the app attached both panes, the tree reported the private daemon's three panes, both markers echoed, and the check reported no errors. Details are in the [verification record](verification.md#core-0100-real-streamer-integration-2026-12-14).
- The same binary accepted the served command's flag set on a loopback pair with a throwaway certificate and API key: TLS served the build (200), a websocket without the key was refused (401), a key from an unlisted origin was refused (403), and a key from a listed origin upgraded both the metadata and a pane session (101).
- `make checkall` and `make checkall-ci` passed on a 16-core Apple M4 Max Mac at a 1-minute load of 32 to 35 (the gate has no timing-sensitive leg): protocol hash, Biome (628 files), strict TypeScript, Vitest (204 files, 2553 passed, 1 skipped), production build, bundle budget, observatory assets, Gitleaks and the high-severity dependency audit (184 packages).
- Not verified: a websocket from the Quest, typing in the headset, and images or jamo text in a pane on the headset. Physical Quest acceptance was not performed.

## Local installation

The pristine release binaries are staged in this checkout's gitignored `.local/bin`: `streamer-candidate-0.100.0` and `mux-core-0.100.0`, plus the unversioned `streamer-candidate`/`mux-core` refreshed to 0.100.0.

The served LAN streamer was left on `streamer-candidate-0.96.0`. Rotating it is an owner decision: the 0.100.0 binary takes the same command unchanged, and rolling back means respawning the streamer pane on `streamer-candidate-0.96.0`.
