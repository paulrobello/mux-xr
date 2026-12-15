# par-term emu core 0.100.1 review

Mux XR reviewed the official v0.100.1 release at commit `72df1de697e51c970bf136af36ba6700f1ab28d3`, one patch release after the 0.100.0 pin (5 commits; published December 14, 2026, 5:59 PM PST).

## Artifact and protocol verification

- Mux archive SHA-256: `2562014fdea42233520bcaa0fa527ab58cb5e2866bb9edb21b231356c6c87658`, matching the release checksum file.
- Streamer SHA-256: `816cfeb5ddd065dfd8f28f728b5ad3873b6414fae105dfa40de9e32d823cc71d`, matching the release sidecar.
- Both detached minisign signatures verify with the upstream pinned public key `7D5A457F1AB85B55`. Both extracted Apple executables pass `codesign --verify --strict`.
- The generated `terminal_pb.ts` at the release tag is byte-identical to the vendored binding: SHA-256 `e9eeb0d58e96c4310b922ba858485b87503dde456ab59952e920c7b08581a643`. The vendored `cell-border-geometry.ts` and `cell-border-grid.ts` are byte-identical to the core's `web-terminal-frontend/lib/` copies at the tag, and nothing under `web-terminal-frontend` or `src/streaming` changed since v0.100.0. No vendored file changed and no client protocol change is required.

Sources: [v0.100.1 release](https://github.com/paulrobello/par-term-emu-core-rust/releases/tag/v0.100.1), [tagged changelog](https://github.com/paulrobello/par-term-emu-core-rust/blob/v0.100.1/CHANGELOG.md), and [signature check script](https://github.com/paulrobello/par-term-emu-core-rust/blob/v0.100.1/scripts/check-release-signatures.sh).

## What changed

- **A raw rest-of-line argument keeps its apostrophe (`78d8d2e6`).** The quote-balance gate added in the 0.100.0 train judged a whole command line, so `rename-window -t @N it's docs` was refused as an unterminated quote. The shell line of `respawn-pane` and the title of `show-notification` had the same exposure. The gate now stops where each raw tail begins, because a name, a command line and a title are data and their quotes are literal. Flags and quoted grammar payloads stay gated.
- **A red test fails a release cut before anything publishes (`8055b9c2`).** The release workflow runs the three Rust suites the crates.io publish gates on ahead of the GitHub Release. At the 0.100.0 cut one timing-dependent test failed only inside the crates.io job, after the GitHub Release and PyPI had landed.
- The rest is tests and version bumps.

Mux XR's client sends none of the three commands with a raw tail, and `scripts/pane-lifecycle-check.ts` runs `respawn-pane` with only `-t`, so the fix reaches Mux XR only through other clients on the same daemon. The mux streamer links the par-mux crate, so its binary differs from 0.100.0 while its streaming code is the same.

## Compatibility boundaries

- No protocol, auth, origin, flag or policy change against 0.100.0. The boundaries in the [0.100.0 review](core-0.100.0-review.md) stand. The 0.100.1 streamer's `--help` output is identical to the 0.100.0 streamer's apart from the binary's name in the usage line.
- **Not yet in a release.** Since 0.99.0 the daemon can miss its allocator trim after a burst of panes that opened and closed inside one 5-second reaper backstop, because the open-pane count was read only inside a reap pass. The trim after each state save still ran, so the memory still came back. The fix is upstream commit `fa147899` (December 14, 2026, 5:53 PM PST), which no release tag contained when this was written.

## Known upstream gap

None new on Mux XR's path.

## Qualification

Verified December 14, 2026 (America/Los_Angeles):

- **The fix, on private daemons.** 0.100.0 refused `rename-window -t @0 it's docs` with "unterminated quote" and left the name unchanged. 0.100.1 accepted it and listed the window as `it's docs`. On 0.100.1 an unclosed quote on the `-t` target and an unclosed quote before a quoted value are both still refused. `respawn-pane` with an apostrophe in its shell line was refused by 0.100.0 as an unterminated quote, and by 0.100.1 only because the target pane was still running.
- `make real-app-check` passed twice against a private 0.100.1 daemon and streamer pair started with `--allow-unauthenticated --read-write`, at a 1-minute load of 13 to 14: the app attached both panes, the metadata probe created no viewer session, both markers echoed, and the check reported no errors. Details are in the [verification record](verification.md#core-01001-real-streamer-integration-2026-12-14).
- The same binary accepted the served command's flag set on a loopback pair with a throwaway certificate and API key: TLS served the build (200), a websocket without the key was refused (401), a key from an unlisted origin was refused (403), and a key from a listed origin upgraded both the metadata and a pane session (101). An unknown pane id upgraded and was then dropped without a close frame. Its Content-Security-Policy is identical to the served 0.96.0 streamer's apart from the per-response nonce, and both negotiate TLS 1.3.
- `make checkall-ci` passed on a 16-core Apple M4 Max Mac at a 1-minute load of 22 to 34 (the gate has no timing-sensitive leg): protocol hash, Biome (629 files), strict TypeScript, Vitest (204 files, 2553 passed, 1 skipped), production build, bundle budget, observatory assets, Gitleaks and the high-severity dependency audit (184 packages).
- Not verified: a websocket from the Quest and typing in the headset. Physical Quest acceptance was not performed.

## Local installation

The pristine release binaries are staged in this checkout's gitignored `.local/bin`: `streamer-candidate-0.100.1` and `mux-core-0.100.1`, plus the unversioned `streamer-candidate`/`mux-core` refreshed to 0.100.1 by rename, since no process ran from those names.

At the owner's direction the served LAN streamer was rotated to `streamer-candidate-0.100.1` on December 14, 2026 at 8:12 PM PST, by respawning its pane with the same command and only the binary path changed. Rolling back means respawning that pane on `streamer-candidate-0.96.0`.
