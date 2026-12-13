# `pi` package

Enabled skills are added to `settings.skills` as Nix store paths.

The wrapper renders `mcp.enabled` entries into `$PI_CODING_AGENT_DIR/mcp.json`
(default `~/.pi/agent/mcp.json`) and replaces the file on every launch, so
changes made through `/mcp` or `pi mcp add/remove` do not persist. Project
`.pi/mcp.json` files still work.

Remote OAuth is discovered automatically; the shared `auth` config can supply
`clientId`, `clientSecret`, and `scopes`. SSE is unsupported; use streamable
HTTP.

Two bundled extensions are off by default:

- `extensions.linearIssue.enable` links each session to a Linear issue and can
  track its costs there; see
  [`pi-linear-issue`](extensions/linear-issue/README.md).
- `extensions.subagents.enable` loads
  [pi-subagents](https://github.com/nicobailon/pi-subagents) with its skills
  and prompts.

Remove any `pi-mcp-adapter` extension: an extension that registers `/mcp`
disables native MCP support.

```nix
(agents-lib.packages.${pkgs.stdenv.hostPlatform.system}.pi.configuration.apply {
  agents.skills.create-plan.enable = true;

  mcp.enabled = [ "linear" ];

  settings.packages = [ "@acme/pi-extension" ];
}).wrapper
```
