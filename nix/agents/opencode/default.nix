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
  wrappedAgents.opencode = {
    adapter = flake-parts-lib.importApply ./adapter.nix { inputs = coreInputs; };
    configuration =
      { lib, ... }:
      {
        settings = {
          share = lib.mkForce "disabled";
          experimental.openTelemetry = lib.mkForce false;
        };
      };
  };

  perSystem =
    { pkgs, config, ... }:
    {
      checks.opencode-skills = import ./skills-check.nix {
        inherit pkgs coreLib;
        inherit (config) packages;
      };
    };
}
