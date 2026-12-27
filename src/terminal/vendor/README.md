# Terminal protocol provenance

The modules here are vendored from Paul Robello's MIT-licensed
`par-term-emu-core-rust` web frontend at the core release pinned in the
project-root `core-release.json` (currently v0.104.0, commit
`40cde7f59fcb04dd309805da833fb7a61ac0a930`).

- `terminal_pb.ts` is the generated `protoc-gen-es` schema, byte-identical
  to the binding at that tag. SHA-256:
  `7d1ea02ae0d845538d0de80183ae1dab6e8158ae30819d26e246db5b42362257`.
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
