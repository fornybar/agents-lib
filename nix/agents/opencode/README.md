# `opencode` package

Set `mcp.enabled` to render named `mcp.registry` entries into OpenCode's native
`mcp` config. Remote OAuth uses the shared `auth` config, for example
`auth = { };` or `auth.scopes = [ "..." ];`.

```nix
(agents-lib.packages.${pkgs.stdenv.hostPlatform.system}.opencode.configuration.apply {
  mcp.enabled = [ "linear" ];

  agents.skills.create-plan.enable = true;

  settings = {
    model = "anthropic/claude-opus-5-5";
    small_model = "anthropic/claude-haiku-5-5";
  };
}).wrapper
```
