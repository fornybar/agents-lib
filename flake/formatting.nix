{ inputs, ... }:
{
  imports = [ inputs.treefmt.flakeModule ];

  perSystem.treefmt = {
    flakeCheck = false;
    projectRootFile = "flake.nix";
    programs = {
      nixfmt.enable = true;
      prettier = {
        enable = true;
        includes = [
          "*.mjs"
          "*.ts"
        ];
      };
    };
  };
}
