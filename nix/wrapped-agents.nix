{
  coreInputs,
  lib,
  config,
  ...
}:
let
  coreLib = import ./lib {
    inherit lib;
    inherit (coreInputs) wrappers;
  };

  evalWrapperModule =
    { pkgs, modules }:
    coreLib.wrapModule {
      inherit pkgs;
      imports = modules ++ [ config.wrapperModule ];
    };
in
{
  options = {
    agentsLib = lib.mkOption {
      type = lib.types.lazyAttrsOf lib.types.raw;
      readOnly = true;
      description = ''
        Library functions of the agent wrappers. Not a flake output: the
        importing flake decides whether to export it, for example as flake.lib.
      '';
    };

    wrapperModule = lib.mkOption {
      type = lib.types.deferredModule;
      default = { };
      description = "Wrapper module applied to every wrapped agent.";
    };

    wrappedAgents = lib.mkOption {
      type = lib.types.attrsOf (
        lib.types.submodule {
          options = {
            adapter = lib.mkOption { type = lib.types.raw; };
            configuration = lib.mkOption { type = lib.types.deferredModule; };
          };
        }
      );
      default = { };
    };
  };

  config = {
    agentsLib = coreLib // {
      inherit evalWrapperModule;
    };
    flake.modules.wrapper = lib.mapAttrs (_: agent: agent.adapter) config.wrappedAgents;
    perSystem =
      { pkgs, ... }:
      {
        packages = lib.mapAttrs (
          _: agent:
          (evalWrapperModule {
            inherit pkgs;
            modules = [
              agent.adapter
              agent.configuration
            ];
          }).wrapper
        ) config.wrappedAgents;
      };
  };
}
