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
  wrappedAgents.omp = {
    adapter = flake-parts-lib.importApply ./adapter.nix { inputs = coreInputs; };
    configuration = { };
  };

  perSystem =
    { pkgs, config, ... }:
    {
      checks.omp-skills = import ./skills-check.nix {
        inherit pkgs coreLib;
        inherit (config) packages;
      };
    };
}
