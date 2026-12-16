# AGENTS.md

## Build, test, lint
- Run all checks: `nix flake check`.
- Build a wrapper: `nix build .#<agent>`; smoke test it with `nix run .#<agent> -- --help` (`claude` uses `--version`).
- Format: `nix fmt` (nixfmt, and prettier for `*.mjs` and `*.ts`).

## Architecture
- A flake-parts flake. `nix/` is the core module, exported as `modules.flake.core`. It receives only the inputs `nixpkgs`, `flake-parts`, `wrappers` and `llm-agents` as `coreInputs`; it must not use `inputs`, `inputs.self`, or the repo root.
- Each agent has an adapter in `nix/agents/<agent>/`; `wrappedAgents.<agent>.configuration` configures one agent and `wrapperModule` every agent. Adapters are exported as `modules.wrapper.<agent>`.
- MCP servers are registered in `nix/mcp/` and `nix/packages/*/mcp.nix`; skills are validated and bundled by `nix/lib/skill-sources.nix`.
- Library functions are the flake-parts option `agentsLib`; `flake.nix` exports them as `lib`.
- `flake/` holds repo-only modules (formatting) that are not part of the core module.

## Rules
- Keep the wrappers free of any company or provider-specific configuration: consumers add that through `configuration.apply` or their own flake.
- Preserve existing option names, env var names and CLI flag names exactly.
- Commit messages and PR titles are conventional commits (`feat:`, `fix:`, `docs:` and so on). release-please reads them from `main` to cut releases, so a wrong type makes a wrong version. A `fix(deps):` is an update of the pinned `llm-agents`.
- Do not edit `CHANGELOG.md`, `version.txt` or `.release-please-manifest.json` by hand; the release pull request owns them.
