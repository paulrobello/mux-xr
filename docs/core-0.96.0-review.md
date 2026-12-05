# par-term emu core 0.96.0 review

Mux XR reviewed the official v0.96.0 release at commit `b6c5964e715702336db297817ddb8c0bf947006c`, one release after the 0.95.0 pin (42 commits, published December 4, 2026, 9:47 PM PST).

## Artifact and protocol verification

- Mux archive SHA-256: `c0e5cdf74c75967f04bb0493bb4d3ed27d583502ca6ff5e30cc960bbc3ede5f0`, matching the release checksum file.
- Streamer SHA-256: `eb0c2e27f6680fd5b5e1cefee829ef2fee257196b6854822e4f8bcb2984439fe`, matching the release sidecar.
- Both detached minisign signatures verify with the upstream pinned public key `7D5A457F1AB85B55`. Both extracted Apple executables pass `codesign --verify --strict`.
- The generated `terminal_pb.ts` at the release tag is byte-identical to the vendored binding: SHA-256 `e9eeb0d58e96c4310b922ba858485b87503dde456ab59952e920c7b08581a643`. The vendored `cell-border-geometry.ts` and `cell-border-grid.ts` are byte-identical to the core's `web-terminal-frontend/lib/` copies at the tag as well. No vendored file changed and no client protocol change is required.
- The macOS mux archive now also carries the `Par-mux.app` launcher (`5d1bbf5c`). [core-pin](../scripts/core-pin.ts) stages the file named exactly `par-mux`, and the launcher is `Par-mux.app/Contents/MacOS/Par-mux`, so the staged `mux-core` is still the daemon binary.

Sources: [v0.96.0 release](https://github.com/paulrobello/par-term-emu-core-rust/releases/tag/v0.96.0), [tagged changelog](https://github.com/paulrobello/par-term-emu-core-rust/blob/v0.96.0/CHANGELOG.md), and [signature check script](https://github.com/paulrobello/par-term-emu-core-rust/blob/v0.96.0/scripts/check-release-signatures.sh).

## Useful changes

- **Viewer reconnects no longer wait behind a new session's daemon handshake (ARC-003, `0a5aa78a`).** Each Mux XR terminal surface opens a `/ws?session=pane-<id>` viewer socket, and the app opens every attached pane together on start and on each reconnect. The streamer used to hold its admission lock across a new session's whole daemon handshake, so a reconnect to a session it already served queued behind that handshake. An existing session now admits with only a viewer-slot claim. Two simultaneous connects to one new session id also join a single mirror instead of racing to build two. Mux XR benefits with no client change.
- **Each new-session handshake is bounded to 5 seconds (ARC-003).** The version exchange, `list-commands`, `pane-info` and the refresh seed share one deadline. The five-second budget starts after the handshake lock is acquired, so it does not include time queued behind another new session.
- **A failed capability query fails the connect instead of dropping cell borders (ARC-002, `0a5aa78a`).** `list-commands` is how the streamer learns whether the daemon supports cell-border reports. Before this release a failed `list-commands` could be read as an older daemon, so a timeout or a real failure of the command left the session running without border reports until its next reconnect. Mux XR declares `cell_border_support` and paints borders, so that failure showed up only as borders missing. A daemon that predates `list-commands` still degrades without borders.

The rest of the release does not change Mux XR's path:

- The mirror retarget guard (ARC-002, `9379da22`) makes a workspace switch swap pane, window, status, process and cwd as one value. It applies to the `workspace-active` session, which Mux XR does not open.
- `StreamingServer::send_output` now reports a full output queue (QA-004, `5a3691fd`). Only the Python binding calls it. The mux streamer's forward path waits for capacity with a blocking send and drops nothing.
- `log_pty_write` (QA-005, `f2b103f6`) completes the `DEBUG_LEVEL` diagnostics pair: with trace logging enabled, typed input is logged in hex beside the reader's existing output log. Keep trace logging off in shared deployments because it can include typed secrets.
- Upload staging moves under the per-UID socket directory with a fail-closed guard (SEC-001, `9caeb36c`). Mux XR sends no client uploads. Its dictation and picture uploads go to its own host service.
- QA-001 moves the cell-border encoder into the shared `cell_borders` module with a parity test. That is Rust only. The TypeScript border client Mux XR vendors is unchanged.
- ARC-005 (tree-lock handle and ratchet), ARC-008 (agent module regrouping), QA-007 (attach test readiness polls), the dependency and workflow gates (SEC-002, SEC-003, ARC-001, ARC-004, ARC-006, ARC-007) and the documentation repairs are daemon, test and release tooling.

## Compatibility boundaries

- A new viewer session whose daemon handshake exceeds 5 seconds now fails where per-command timeouts previously allowed a longer handshake. Reconnects to sessions the streamer already serves do no handshake and are unaffected. The Mux XR surface retries a failed connect with backoff (500 ms doubling to a 5 s cap), so a slow daemon costs a retry rather than a socket that never opens.
- A timeout or closed connection during `list-commands` now fails the connect. Before, the same session came up without border reports.
- The streamer's Content-Security-Policy dropped the Google Fonts and jsDelivr origins and adds `https://github.com` to `img-src`. Mux XR self-hosts its five font files. The one reference to those origins in its build is Troika's bundled unicode fallback data URL, which `connect-src` blocked before and after. Compared by serving the same build from the 0.90.0 and 0.96.0 streamers.
- No protocol, auth or origin changes affect Mux XR. The read-only streaming default from 0.92.0 stands, so the private-pair recipe and the served streamer both need `--read-write` for typing. The 0.96.0 streamer accepts every flag the served 0.90.0 command used and adds only `--read-write`.

## Known upstream gap

None new.

## Qualification

Verified December 5, 2026 (America/Los_Angeles):

- `make checkall` and `make checkall-ci` passed on a 16-core Apple M4 Max Mac at a 1-minute load of 8 to 13: protocol hash, Biome, strict TypeScript, Vitest (197 files, 2482 passed, 1 skipped), production build, bundle budget, observatory assets, Gitleaks and the high-severity dependency audit.
- `make real-app-check` passed against a private 0.96.0 daemon and streamer pair started with `--allow-unauthenticated --read-write`. The app attached both panes, the tree reported three panes (the third was the streamer's own pane), both markers echoed, and the check reported no errors. Details are in the [verification record](verification.md#core-0960-real-streamer-integration-2026-12-05).
- The same binary accepted the served command's flag set on a loopback pair with a throwaway certificate and API key: TLS served the build, a websocket without the key was refused (401), a key from an unlisted origin was refused (403), and a key from a listed origin upgraded both the metadata and a pane session (101).
- Not verified: a websocket from the Quest, typing in the headset, and cell borders on the headset. Physical Quest acceptance was not performed.

## Local installation

The pristine release binaries are staged in this checkout's gitignored `.local/bin`: `streamer-candidate-0.96.0` and `mux-core-0.96.0`, plus the unversioned `streamer-candidate`/`mux-core` refreshed to 0.96.0.

The served LAN streamer was found down during this review. It had answered at 7:49 AM, and by 8:03 AM no process, pane or 4240 listener remained, with no daemon restart in between. It was restored on `streamer-candidate-0.96.0` as the window `lan-streamer` in the mux-xr session, with the previous flags and `--read-write`. Over the LAN address it serves the current `dist` build under the 0.96.0 policy and refuses an unkeyed websocket. Rolling back means respawning that pane with `streamer-candidate-0.90.0` and no `--read-write`.
