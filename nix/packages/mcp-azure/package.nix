{ pkgs, ... }:

let
  inherit (pkgs)
    azure-cli
    azure-mcp
    icu
    lib
    openssl
    stdenv
    ;
  runtimeLibraries = [
    icu
    openssl
  ];
in
azure-mcp.overrideAttrs (old: {
  buildInputs = old.buildInputs ++ lib.optionals stdenv.hostPlatform.isLinux runtimeLibraries;

  # Where azmcp is a .NET single-file app, strip removes its assemblies.
  dontStrip = true;

  # Not wrapProgram: the server takes its command name from its file name, and
  # .azure-mcp-wrapped gives an empty name, so the server exits.
  installPhase = ''
    runHook preInstall

    install -Dm755 ./azmcp "$out/libexec/azure-mcp/azmcp"
    cp -r ./Instrumentation "$out/libexec/azure-mcp/"
    makeWrapper "$out/libexec/azure-mcp/azmcp" "$out/bin/azure-mcp" \
      --prefix PATH : ${lib.makeBinPath [ azure-cli ]} \
      ${lib.optionalString stdenv.hostPlatform.isLinux "--prefix LD_LIBRARY_PATH : ${lib.makeLibraryPath runtimeLibraries}"}

    runHook postInstall
  '';
})
