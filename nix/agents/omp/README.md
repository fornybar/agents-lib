# `omp` package

[Oh My Pi](https://github.com/can1357/oh-my-pi) is a fork of Pi. The wrapper
configures it like the [`pi`](../pi/README.md) package, using omp's native
layout under `~/.omp/agent`:

- `models.yml`: the `models` option.
- `config.yml`: the `settings` option, passed as a `--config` overlay so user
  settings in `~/.omp/agent/config.yml` persist.
- `mcp.json`: MCP servers, auto-discovered by omp when `mcp.enabled` is
  non-empty.

Enabled skills are exposed through `skills.customDirectories` in the overlay.
omp replaces config arrays across layers, so this overrides user-global
`skills.customDirectories`; declare extra directories in `settings`.

```nix
(agents-lib.packages.${pkgs.stdenv.hostPlatform.system}.omp.configuration.apply {
  agents.skills.create-plan.enable = true;

  mcp.enabled = [ "linear" ];

  settings."appearance.theme.dark" = "titanium";
}).wrapper
```
