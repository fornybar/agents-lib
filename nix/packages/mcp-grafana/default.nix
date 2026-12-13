{
  perSystem =
    { pkgs, ... }:
    {
      packages.mcp-grafana = import ./package.nix { inherit pkgs; };
    };
}
