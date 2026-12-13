{ pkgs, ... }:
pkgs.buildGoModule rec {
  pname = "mcp-grafana";
  version = "1.5.1";

  src = pkgs.fetchFromGitHub {
    owner = "grafana";
    repo = "mcp-grafana";
    rev = "v${version}";
    hash = "sha256-Lh6wjyyzYebF9sY9MteKOPy3aF3s8FjBr5yirMNglt4=";
  };

  subPackages = [ "cmd/mcp-grafana" ];
  vendorHash = "sha256-K2pe56Q9jPJ+4YTdMTywhbqj73GiEoYm5kVoBA7bW8U=";

  meta.mainProgram = pname;
}
