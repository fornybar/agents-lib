{ getPackage }:
{
  config,
  lib,
  ...
}:
let
  azureMcp = getPackage config.pkgs.stdenv.hostPlatform.system;
in
{
  mcp.registry.azure = {
    transport = "stdio";
    command = lib.getExe azureMcp;
    args = [
      "server"
      "start"
      "--mode"
      "namespace"
      "--read-only"
    ];
    env.AZURE_MCP_COLLECT_TELEMETRY_MICROSOFT = "false";
  };
}
