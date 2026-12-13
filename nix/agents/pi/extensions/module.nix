{ config, lib, ... }:
let
  cfg = config.extensions;
  linearIssue = import ./linear-issue { inherit (config) pkgs; };
  subagents = import ./subagents { inherit (config) pkgs; };
in
{
  options.extensions = {
    linearIssue.enable = lib.mkEnableOption ''
      the Linear issue extension. At startup it asks the user to link a Linear
      issue or skip, and blocks model turns until they choose. It can track
      session costs in the issue description
    '';

    subagents.enable = lib.mkEnableOption "the pi-subagents extension with its skills and prompts";
  };

  config = lib.mkMerge [
    (lib.mkIf cfg.linearIssue.enable {
      bundledExtensions = lib.mkBefore [ "${linearIssue}/src/index.ts" ];
      mcp.registry.linear.auth.provider = "linear";
    })

    (lib.mkIf cfg.subagents.enable {
      bundledExtensions = [ "${subagents}/bundle/index.js" ];
      settings = {
        skills = [ "${subagents}/skills" ];
        prompts = [ "${subagents}/prompts" ];
      };
    })
  ];
}
