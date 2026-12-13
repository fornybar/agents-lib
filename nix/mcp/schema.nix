{ config, lib, ... }:
let
  serverType = lib.types.attrsOf lib.types.anything;

  enabledServers = lib.genAttrs config.mcp.enabled (name: config.mcp.registry.${name});
in
{
  options.mcp = {
    registry = lib.mkOption {
      type = lib.types.attrsOf serverType;
      default = { };
      description = ''
        MCP server registry keyed by server name.

        Common attrs are transport, url, headers, command, args, env, envVars,
        cwd, and extra. Set auth = { }; on remote servers to enable shared
        OAuth rendering. Use headers or extra for client-specific auth schemes.
      '';
    };

    enabled = lib.mkOption {
      type = lib.types.listOf lib.types.str;
      default = [ ];
      description = "Names from mcp.registry enabled for this wrapper.";
    };

    active = lib.mkOption {
      type = lib.types.attrsOf serverType;
      default = { };
      internal = true;
      description = "Enabled MCP servers selected from mcp.registry.";
    };
  };

  config.mcp.active = enabledServers;
}
