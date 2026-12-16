# Contributors

agents-lib began inside an internal repository for configuring AI coding agents
and became its own project in December 2026. The earlier history stays in that
repository, so this file records who built what.

People are listed in the order of their first contribution, not by amount.
Commit counts and line counts say little here: later reorganisations moved and
reformatted earlier work, and no number measures design, direction or review.

## ([@ryanjdillon](https://github.com/ryanjdillon))

Started the project on 2025-10-01 as a NixOS flake that wrapped AI coding tools
with shared configuration, and has set its direction since. Wrote the Grafana
MCP server package (2026-07).

## ([@monochromatti](https://github.com/monochromatti))

- Generalised the flake to more systems and added its checks (2025-11).
- Wrote the shared MCP configuration that every wrapper renders in its own
  format (2026-04).
- Wrote the oh-my-pi (`omp`) wrapper (2026-06).
- Added skill sources from pinned Git repositories (2026-07).
- Turned off upstream telemetry in every wrapper, in a way users cannot turn
  back on (2026-09).
- Restructured the flake with flake-parts and split it into a generic core and
  a company layer, which made this library possible (2026-11).
- Wrote the Pi extension that links sessions to Linear issues and tracks their
  costs, and bundled pi-subagents (2026-11).

## [@kfollesdal](https://github.com/kfollesdal)

- Wrote the first Claude Code, OpenCode and Codex wrappers (2026-02).
- Replaced the single shared wrapper with a configuration for each tool
  (2026-03).
- Moved the wrappers onto the wrapper-module system and wrote the first
  `evalWrapperModule` and `mkSkillsFromDirectory` functions (2026-04). Both are
  still part of this library's API.

## ([@dvXcode](https://github.com/dvXcode))

- Added the Azure and Microsoft Learn MCP servers (2026-08) and kept the Azure
  and Grafana servers up to date.
- Fixed the Codex wrapper's MCP token forwarding and restricted its model
  catalog to the configured models (2026-08, 2026-09).
- Kept the pinned agent versions current from 2026-07 onwards.

## Others

- [@maberggrav](https://github.com/maberggrav): Pi wrapper fixes (2026-06).
- [@harvidsen](https://github.com/harvidsen): a fix to the Pi Linear
  extension's cost tracking prompt (2026-11).

If your work is missing or described wrongly, open a pull request.
