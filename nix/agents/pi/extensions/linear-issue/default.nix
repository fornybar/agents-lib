{ pkgs }:
pkgs.buildNpmPackage {
  pname = "pi-linear-issue";
  version = "1.0.0";
  src = pkgs.lib.cleanSourceWith {
    src = ./.;
    filter = path: type: builtins.baseNameOf path != "node_modules";
  };
  npmFlags = [ "--ignore-scripts" ];
  npmDepsHash = "sha256-ngw0dN/0TuQqdky12YEfroZucpzHCywji42ZJNER3+s=";
  npmBuildScript = "typecheck";
  installPhase = ''
    runHook preInstall
    npm prune --omit=dev --ignore-scripts --offline
    mkdir -p "$out"
    cp -r src tests package.json tsconfig.json "$out/"
    cp -r node_modules "$out/"
    runHook postInstall
  '';
}
