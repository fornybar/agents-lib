{ lib, wrappers }:
let
  skills = import ./skills.nix { inherit lib; };
  skillSources = import ./skill-sources.nix { inherit lib; };
in
{
  mcp = import ./mcp.nix { inherit lib; };
  inherit (wrappers.lib) wrapModule;
  inherit (skills) mkSkillsFromDirectory;
  inherit (skillSources) mkSkillSet;
}
