{
  coreInputs,
  config,
  flake-parts-lib,
  ...
}:
let
  coreLib = config.agentsLib;
in
{
  wrappedAgents.codex = {
    adapter = flake-parts-lib.importApply ./adapter.nix { inputs = coreInputs; };
    configuration =
      { lib, ... }:
      {
        settings = {
          otel = {
            exporter = lib.mkForce "none";
            metrics_exporter = lib.mkForce "none";
            trace_exporter = lib.mkForce "none";
            log_user_prompt = lib.mkForce false;
          };
          analytics.enabled = lib.mkForce false;
        };
      };
  };

  perSystem =
    { pkgs, config, ... }:
    {
      checks.codex-skills = import ./check.nix {
        inherit pkgs coreLib;
        inherit (config) packages;
      };
      checks.codex-mcp = import ./mcp-check.nix {
        inherit pkgs coreLib;
        inherit (config) packages;
      };
    };
}
