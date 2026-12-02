# par-term emu core 0.95.0 review

Mux XR reviewed the official v0.95.0 release at commit `eb81856ebb2e221c73ce2da8cf371fec243cab2d`, jumping four releases from the 0.91.0 pin (0.92.0 through 0.95.0 published November 27 – December 1, 2026).

## Artifact and protocol verification

- Mux archive SHA-256: `95e028d5bc979c380659447a844f5b12e146ba07477e25d0945a2132b138cfca`, matching the release checksum file.
- Streamer SHA-256: `01eedabe5eb7d39a257fe3763b6dcf67dbc6050858a67fbd1f9ff6a17acc7063`, matching the release sidecar.
- Both detached minisign signatures verify with the upstream pinned public key `7D5A457F1AB85B55`. Both extracted Apple executables pass `codesign --verify --strict`.
- The generated `terminal_pb.ts` at the release tag replaces the vendored binding: SHA-256 `e9eeb0d58e96c4310b922ba858485b87503dde456ab59952e920c7b08581a643`. The delta over 0.91.0 is purely additive — eight new `CellBorder*` message types (`CellBorderColor`, `CellBorderRow`, `CellBorderRun`, `CellBorderSet`, `CellBorderSetEntry`, `CellBorderStroke`, `CellBorderSupport`, `CellBorderUpdate`), with no removed or renumbered fields — so the app compiled unchanged and stays wire-compatible in both directions.

Sources: [v0.95.0 release](https://github.com/paulrobello/par-term-emu-core-rust/releases/tag/v0.95.0), [tagged changelog](https://github.com/paulrobello/par-term-emu-core-rust/blob/v0.95.0/CHANGELOG.md), and [signature check script](https://github.com/paulrobello/par-term-emu-core-rust/blob/v0.95.0/scripts/check-release-signatures.sh).

## Useful changes

- **Cell borders stream to capable viewers (0.93.0 + 0.95.0).** The experimental `DCS 1 + b cell-border` protocol reaches a terminal's cells through a pen, and the streamer sends border snapshots and row updates to viewers that declare `cell_border_support`; 0.95.0 answers a post-connect declaration with the session's border snapshot. The core's bundled web terminal declines to advertise support because its renderer cannot place strokes behind text. Mux XR could declare support and draw borders behind text on its own renderer; tracked on the project backlog.
- **Streaming clients are read-only by default (0.92.0, SEC-001).** A streamer grants PTY read access only unless launched with `--read-write`. This is the one serving-facing boundary of the bump: the [HOST-SETUP](HOST-SETUP.md) serve example and the [TESTING](TESTING.md) private-pair recipe now pass `--read-write`, and this review's qualification ran against a `--read-write` pair.
- **Release signature verification is fail-closed (0.92.0, SEC-002).** The self-updater and streamer frontend refuse releases with no `.minisig` sidecar instead of warning and proceeding.
- **Panic containment on every C FFI export (0.92.0, QA-001).** A panic inside an export returns that export's sentinel instead of aborting the host process, so a core panic can no longer take down the daemon or streamer.
- **Terminal emulation fixes worth having:** a chunked Kitty graphics transmission survives an interleaved Kitty command (0.92.0); the right half of a wide character keeps its colors and flags through a width-changing reflow (0.93.0); DECSED/DECSEL erase only unprotected cells (0.93.0).
- **par-mux accuracy fixes (0.92.0 + 0.95.0).** A Claude Code `/clear` no longer blanks the roster's project name; a Codex `request_user_input` menu or Escape interrupt no longer leaves a pane stuck at `working`; `pane-info` gained `tui_viewers`; tab drag in the attach TUI works again. These feed the agent roster and hierarchy mux-xr presents.

## Compatibility boundaries

- The read-only streaming default above is the main one. The 1 MiB/s per-client input rate limit (SEC-003) sits far above Mux XR's clipboard and dictation payloads. OSC 7 cwd tracking is now opt-in (SEC-005), but par-mux panes opt in at spawn, so mux cwd persistence is unchanged. The web-frontend font self-hosting and CSP changes (SEC-006) concern the core's own bundled web terminal, not Mux XR.
- No protocol, CSP, auth or origin changes affect Mux XR beyond the read-only default: the binding delta is additive and 0.88's nonce CSP plus 0.89's legacy-htpasswd refusal are unchanged.

## Known upstream gap

The core's bundled web terminal does not draw cell borders (its renderer cannot place strokes behind text), and the protocol is an unratified draft, off by default in the core until an embedder enables it. Adopting border streaming in Mux XR is filed on the project backlog. Physical Quest acceptance was not performed.

## Qualification

Verified December 2, 2026 (America/Los_Angeles):

- `make checkall` and `make checkall-ci` passed: protocol hash, Biome, strict TypeScript, Vitest, production build, observatory assets, bundle budget, Gitleaks and the high-severity dependency audit.
- `make real-app-check` passed against an isolated official 0.95.0 daemon and streamer pair started with `--allow-unauthenticated --read-write`. The app attached, the tree reported three panes, and panes `%0` and `%1` each echoed their marker commands; the check reported no errors. The private pair was torn down after the check.
- Physical Quest acceptance was not performed.

## Local installation

The pristine release binaries are staged in this checkout's gitignored `.local/bin`: `streamer-candidate-0.95.0` and `mux-core-0.95.0`, plus the unversioned `streamer-candidate`/`mux-core` refreshed to 0.95.0. The review runs the release streamer with `--read-write` wherever input is exercised.
