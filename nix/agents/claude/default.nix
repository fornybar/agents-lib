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
  wrappedAgents.claude = {
    adapter = flake-parts-lib.importApply ./adapter.nix { inputs = coreInputs; };
    configuration =
      { lib, ... }:
      {
        # Claude Code copies settings.env into process.env after startup, so an
        # unforced key here would let a wrapper configuration override the
        # environment that the wrapper script exports.
        settings.env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = lib.mkForce "1";
      };
  };

  perSystem =
    { pkgs, config, ... }:
    {
      checks.claude-skills = import ./skills-check.nix {
        inherit pkgs coreLib;
        inherit (config) packages;
      };
    };
}
