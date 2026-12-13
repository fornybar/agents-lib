{
  flake.modules.wrapper.mcp = ./schema.nix;
  wrapperModule.imports = [
    ./schema.nix
    ./linear.nix
    ./microsoft-learn.nix
  ];
}
