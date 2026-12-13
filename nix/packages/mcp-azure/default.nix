{ withSystem, ... }:
{
  wrapperModule.imports = [
    (import ./mcp.nix {
      getPackage = system: withSystem system ({ config, ... }: config.packages.mcp-azure);
    })
  ];

  perSystem =
    { pkgs, config, ... }:
    {
      packages.mcp-azure = import ./package.nix { inherit pkgs; };
      checks.azure-mcp = import ./check.nix {
        inherit pkgs;
        package = config.packages.mcp-azure;
      };
    };
}
