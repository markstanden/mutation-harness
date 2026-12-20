# Mutation harness

Shared, audit-only mutation-testing engine and container images for the estate.

The engine owns the stack-neutral machinery — concurrency and resource-cap
settings, container lifecycle, audit orchestration, coverage/report parsing,
rich baseline rendering and survivor comparison. Each adopting repository owns
its own mutation scope, test selection and exclusions, Stryker pins, baseline and
thin digest-pinned launcher.

Images are published to GHCR in Node-only and Node-plus-.NET variants so an
adopting repository pulls only the toolchain it needs. Mutation testing remains
on-demand and audit-only; nothing here enters a repository's product dependency
graph or its `defined` gate configuration.

Status: repository initialised; implementation is in flight.
