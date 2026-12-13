{ pkgs, ... }:

let
  inherit (pkgs)
    azure-cli
    azure-mcp
    icu
    lib
    makeWrapper
    openssl
    stdenv
    ;
  runtimeLibraries = [
    icu
    openssl
  ];
in
azure-mcp.overrideAttrs (old: {
  nativeBuildInputs = old.nativeBuildInputs ++ [ makeWrapper ];
  buildInputs = old.buildInputs ++ lib.optionals stdenv.hostPlatform.isLinux runtimeLibraries;

  # The current nixpkgs package handles the native archive layout. Keep the
  # additional runtime libraries required by the .NET host on Linux.
  installPhase = ''
    runHook preInstall

    install -Dm755 ./azmcp "$out/bin/azure-mcp"
    cp -r ./Instrumentation "$out/bin/"
    wrapProgram "$out/bin/azure-mcp" \
      --prefix PATH : ${lib.makeBinPath [ azure-cli ]} \
      ${lib.optionalString stdenv.hostPlatform.isLinux "--prefix LD_LIBRARY_PATH : ${lib.makeLibraryPath runtimeLibraries}"}

    runHook postInstall
  '';
})
