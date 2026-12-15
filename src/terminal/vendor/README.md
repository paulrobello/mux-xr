# Terminal protocol provenance

The modules here are vendored from Paul Robello's MIT-licensed
`par-term-emu-core-rust` web frontend at the core release pinned in the
project-root `core-release.json` (currently v0.100.0, commit
`e61f00c5191ebb534cea172953111754d6e2daed`).

- `terminal_pb.ts` is the generated `protoc-gen-es` schema, byte-identical
  to the binding at that tag. SHA-256:
  `e9eeb0d58e96c4310b922ba858485b87503dde456ab59952e920c7b08581a643`.
- `cell-border-geometry.ts` and `cell-border-grid.ts` are the core's
  TypeScript border client (geometry engine and buffer-row state), pinned
  to the same tag; the geometry is held to the core's committed golden
  fixture by `tests/terminal-cell-border-vendor.test.ts` with
  `tests/fixtures/cell-border-geometry-golden.json` (81 cases).
- The wrapper in `../protocol.ts` handles the one-byte compression flag
  and bounded zlib framing; it does not redefine the protobuf wire format.
- The source of truth is core `proto/terminal.proto` and
  `web-terminal-frontend/lib/` at the pinned tag; its generation command
  is `bun run proto:generate`. Update from a verified compatible core
  revision, preserve the generated files, and rerun the framing, metadata
  and border tests.
