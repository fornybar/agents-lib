# `codex` package

Set `mcp.enabled` to render named `mcp.registry` entries into Codex's native
`mcp_servers` config. Remote OAuth uses the shared `auth` config, for example
`auth = { };` or `auth.scopes = [ "..." ];`. For stdio servers,
`envVars = [ "NAME" ]` forwards selected variables from the wrapper
environment.

```nix
(agents-lib.packages.${pkgs.stdenv.hostPlatform.system}.codex.configuration.apply {
  mcp.enabled = [ "linear" ];

  settings = {
    model = "gpt-5.3-codex";
    approval_policy = "on-failure";
    sandbox_mode = "workspace-write";
  };
}).wrapper
```
