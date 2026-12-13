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
  wrappedAgents.pi = {
    adapter = flake-parts-lib.importApply ./adapter.nix { inputs = coreInputs; };
    configuration =
      { lib, ... }:
      {
        settings = {
          # The wrapper replaces settings.json on every start, so Pi 1.9.1 would replay its intro.
          radiusIntroShown = true;
          enableAnalytics = lib.mkForce false;
        };
      };
  };

  perSystem =
    { pkgs, config, ... }:
    {
      packages.pi-linear-issue = import ./extensions/linear-issue { inherit pkgs; };
      packages.pi-subagents = import ./extensions/subagents { inherit pkgs; };

      checks.pi-skills = import ./skills-check.nix {
        inherit pkgs coreLib;
        inherit (config) packages;
      };
      checks.pi-linear-issue = import ./extensions/linear-issue/check.nix {
        inherit pkgs;
        pi = coreInputs.llm-agents.packages.${pkgs.stdenv.hostPlatform.system}.pi;
        linearIssue = config.packages.pi-linear-issue;
        # Test against both extensions, whatever this flake enables.
        inherit
          (config.packages.pi.configuration.apply {
            extensions.linearIssue.enable = true;
            extensions.subagents.enable = true;
          })
          bundledExtensions
          ;
      };
    };
}
