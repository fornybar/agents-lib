{ coreInputs }:
{
  imports = [
    coreInputs.flake-parts.flakeModules.modules
    ./wrapped-agents.nix
    ./mcp
    ./skills
    ./agents
    ./packages/mcp-azure
    ./packages/mcp-grafana
  ];

  _module.args.coreInputs = coreInputs;
}
