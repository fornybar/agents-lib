# Contributors

agents-lib began inside an internal repository and became its own project in
December 2026. This file records who built what, in the order of first
contribution. Commit and line counts say little here: later reorganisations
moved and reformatted earlier work.

| | Contributor | Built |
| :-: | :-- | :-- |
| <a href="https://github.com/ryanjdillon"><img src="https://github.com/ryanjdillon.png?size=80" width="40" alt="ryanjdillon"></a> | [@ryanjdillon](https://github.com/ryanjdillon) | Started the project in 2025-10 as a NixOS flake wrapping AI coding tools, and has set its direction since.<br>Grafana MCP server package (2026-07) |
| <a href="https://github.com/monochromatti"><img src="https://github.com/monochromatti.png?size=80" width="40" alt="monochromatti"></a> | [@monochromatti](https://github.com/monochromatti) | Multi-system flake and its checks (2025-11)<br>Shared MCP configuration for every wrapper (2026-04)<br>`omp` wrapper (2026-06)<br>Skill sources from pinned Git repositories (2026-07)<br>Telemetry opt-out in every wrapper (2026-09)<br>flake-parts structure and the split into a generic core (2026-11)<br>Pi Linear issue extension with cost tracking, and the pi-subagents bundle (2026-11) |
| <a href="https://github.com/kfollesdal"><img src="https://github.com/kfollesdal.png?size=80" width="40" alt="kfollesdal"></a> | [@kfollesdal](https://github.com/kfollesdal) | First Claude Code, OpenCode and Codex wrappers (2026-02)<br>A configuration per tool instead of one shared wrapper (2026-03)<br>Wrapper-module system, with the first `evalWrapperModule` and `mkSkillsFromDirectory` (2026-04), both still in the API |
| <a href="https://github.com/dvXcode"><img src="https://github.com/dvXcode.png?size=80" width="40" alt="dvXcode"></a> | [@dvXcode](https://github.com/dvXcode) | Azure and Microsoft Learn MCP servers, and their updates (2026-08)<br>Codex MCP token forwarding and model catalog fixes (2026-08, 2026-09)<br>Keeping the pinned agent versions current (2026-07 onwards) |
| <a href="https://github.com/maberggrav"><img src="https://github.com/maberggrav.png?size=80" width="40" alt="maberggrav"></a> | [@maberggrav](https://github.com/maberggrav) | Pi wrapper fixes (2026-06) |
| <a href="https://github.com/harvidsen"><img src="https://github.com/harvidsen.png?size=80" width="40" alt="harvidsen"></a> | [@harvidsen](https://github.com/harvidsen) | Fix to the Pi Linear extension's cost tracking prompt (2026-11) |

Something missing or wrong? Open a pull request.
