{ pkgs }:
pkgs.buildNpmPackage {
  pname = "pi-subagents";
  version = "0.84.0-unstable-2026-10-29";
  src = pkgs.fetchFromGitHub {
    owner = "nicobailon";
    repo = "pi-subagents";
    rev = "eb39ffe5125752625e1350cd03765415dc7e93dd";
    hash = "sha256-O4z467S9MOtEZnyl1fWu7Vi8BND4UpDigmp/Ffs5bb0=";
  };
  npmDepsHash = "sha256-4iHfVe/7y5xTT3tu8hhbrjOMr8OpkvgpCiDdWqMGVoQ=";
  npmBuildScript = "build:pkg";
  installPhase = ''
    runHook preInstall
    npm prune --omit=dev --ignore-scripts --offline
    mkdir -p "$out"
    cp -r dist-pkg/. "$out/"
    cp -r node_modules "$out/"
    runHook postInstall
  '';
}
