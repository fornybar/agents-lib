{
  config,
  lib,
  ...
}:
let
  inherit (import ../lib/skill-sources.nix { inherit lib; }) mkSkillSet;

  # Keep source identity until mkSkillSet materializes it. Contextless store
  # strings can otherwise smuggle undeclared dependencies into a derivation.
  validSkillSource =
    source:
    builtins.isPath source
    || lib.isDerivation source
    || (
      builtins.isString source
      && lib.hasPrefix "${builtins.storeDir}/" source
      && builtins.getContext source != { }
    );
  skillSourceType = lib.types.addCheck lib.types.raw validSkillSource;

  skillType = lib.types.submodule (
    { name, config, ... }:
    {
      options = {
        name = lib.mkOption {
          type = lib.types.str;
          default = name;
          description = "Skill identifier/name.";
        };

        enable = lib.mkEnableOption "skill ${config.name}";

        description = lib.mkOption {
          type = lib.types.nullOr lib.types.str;
          default = null;
          description = "Short description of the skill.";
        };

        path = lib.mkOption {
          type = lib.types.path;
          description = "Path to the skill directory.";
        };
      };
    }
  );
in
{
  options.agents = {
    skills = lib.mkOption {
      type = lib.types.attrsOf skillType;
      default = { };
      description = ''
        Attrset of registered agent skills keyed by skill identifier/name.
      '';
    };

    enabledSkills = lib.mkOption {
      type = lib.types.attrsOf skillType;
      readOnly = true;
      description = ''
        Attrset of registered agent skills with `enable = true`.
      '';
    };

    skillSources = lib.mkOption {
      type = lib.types.listOf skillSourceType;
      default = [ ];
      description = ''
        Immutable directories containing skills. Sources must be paths,
        packages, or context-bearing store-path strings. Every recursively
        discovered SKILL.md is validated and copied into the canonical bundle.
        Use a flake input's outPath or a Nix fetcher such as fetchFromGitHub to
        pin and update sources reproducibly.
      '';
    };

    skillSetName = lib.mkOption {
      type = lib.types.str;
      default = "agent-skills";
      description = "Store name of the canonical skill set.";
    };

    skillSet = lib.mkOption {
      type = lib.types.nullOr lib.types.package;
      internal = true;
      readOnly = true;
      description = "Canonical immutable set of enabled local and external skills.";
    };
  };

  config.agents = {
    enabledSkills = lib.filterAttrs (_: skill: skill.enable) config.agents.skills;
    skillSet =
      if config.agents.skillSources == [ ] && config.agents.enabledSkills == { } then
        null
      else
        mkSkillSet {
          name = config.agents.skillSetName;
          pkgs = config.pkgs;
          sources = config.agents.skillSources;
          localSkills = lib.mapAttrsToList (expectedName: skill: {
            inherit expectedName;
            configuredName = skill.name;
            inherit (skill) path;
          }) config.agents.enabledSkills;
        };
  };
}
