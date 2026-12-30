{ pkgs, ... }:
pkgs.buildGoModule rec {
  pname = "mcp-grafana";
  version = "2.10.0";

  src = pkgs.fetchFromGitHub {
    owner = "grafana";
    repo = "mcp-grafana";
    rev = "v${version}";
    hash = "sha256-KDYfqG7dFcqzA31qhgITFVAzbf86o/xHom36Owevgls=";
  };

  subPackages = [ "cmd/mcp-grafana" ];
  vendorHash = "sha256-WPzMjn3vJtvfr6JcG0Sfn4tdltX9TtO4k4K0GjOdcys=";

  meta.mainProgram = pname;
}
