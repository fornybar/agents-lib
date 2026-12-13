{ inputs, flake-parts-lib, ... }:
let
  # Only these inputs reach core, so core cannot use an input of this flake by accident.
  coreInputs = {
    inherit (inputs)
      nixpkgs
      flake-parts
      wrappers
      llm-agents
      ;
  };
  core = flake-parts-lib.importApply ./module.nix { inherit coreInputs; };
in
{
  imports = [ core ];
  flake.modules.flake.core = core;
}
