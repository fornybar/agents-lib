{ config, ... }:
let
  coreLib = config.agentsLib;
in
{
  flake.modules.wrapper.skills = ./module.nix;
  wrapperModule.imports = [ ./module.nix ];

  perSystem =
    { pkgs, ... }:
    {
      checks.skill-sources = import ./sources-check.nix { inherit pkgs coreLib; };
    };
}
