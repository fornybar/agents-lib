# `claude` package

Set `mcp.enabled` to use named `mcp.registry` entries. Remote OAuth uses the
shared `auth` config, translated to Claude's native MCP JSON; use `auth = { };`
for OAuth-capable remote servers.

```nix
(agents-lib.packages.${pkgs.stdenv.hostPlatform.system}.claude.configuration.apply {
  binName = "claude-work";

  mcp.enabled = [ "linear" "github" ];

  mcp.registry.github = {
    transport = "stdio";
    command = "npx";
    args = [ "-y" "@modelcontextprotocol/server-github" ];
    env.GITHUB_TOKEN = "$GITHUB_TOKEN";
  };

  settings = {
    forceLoginMethod = lib.mkDefault "console";
    includeCoAuthoredBy = false;
  };

  addDirs = [ "/etc/nixos" "$HOME/src" ];
}).wrapper
```
