# AGENTS.md

Shared mutation-audit engine and container images. Audit-only: no product code
lives here, and nothing published from this repository enters a consumer's
product dependency graph.

- Follow the house test-first guidance: read `~/.config/opencode/TESTING.md`,
  load the `create-test` skill before writing tests, and run the `defined` gate.
- `defined comply` is the gate verdict; never weaken a check to reach green.
- Keep engine logic pure in `src/core/` behind injected effects. Effect adapters
  live in `src/adapters/`; CLI wiring lives in `src/cli/`.
- Container images must run as a non-root user and publish immutable semver
  release tags (`vMAJOR.MINOR.PATCH`) plus the mutable `:latest` alias on a
  release tag push; consumers pin a digest. The installed host launcher lives
  in `cli/` and owns container lifecycle; consumers commit no launcher script.
- Do not bake repository-specific scope, exclusions, pins or baselines into the
  engine or image.
