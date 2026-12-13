{
  description = "Nix wrappers for coding agents from numtide/llm-agents.nix, with shared MCP and skills configuration";

  # Binary cache for numtide/llm-agents.nix prebuilt agents. A flake's
  # nixConfig is not applied to the flakes that use it as an input, and only
  # trusted users get it here; otherwise set it in the system nix.conf.
  nixConfig = {
    extra-substituters = [ "https://cache.numtide.com" ];
    extra-trusted-public-keys = [
      "niks3.numtide.com-1:DTx8wZduET09hRmMtKdQDxNNthLQETkc/yaX7M4qK0g="
    ];
  };

  inputs = {
    nixpkgs.url = "github:nixos/nixpkgs/nixos-unstable";
    flake-parts = {
      url = "github:hercules-ci/flake-parts";
      inputs.nixpkgs-lib.follows = "nixpkgs";
    };
    wrappers = {
      url = "github:lassulus/wrappers";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    treefmt = {
      url = "github:numtide/treefmt-nix";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    # Keep upstream's pinned nixpkgs to preserve binary-cache compatibility.
    llm-agents.url = "github:numtide/llm-agents.nix";
  };

  outputs =
    inputs:
    inputs.flake-parts.lib.mkFlake { inherit inputs; } (
      { config, ... }:
      {
        systems = [
          "x86_64-linux"
          "aarch64-linux"
          "aarch64-darwin"
        ];

        imports = [
          ./nix
          ./flake/formatting.nix
          ./flake/smoke
        ];

        flake.lib = config.agentsLib;
      }
    );
}
