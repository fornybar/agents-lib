{
  coreLib,
  packages,
  pkgs,
  ...
}:
let
  inherit (pkgs) lib;
  fakeUpstream = pkgs.writeShellScriptBin "omp" ''
    test "$AGENT_TEST_CREDENTIAL" = omp-test-credential
    test "$1" = --config
    printf '%s\n' "$2" > "$OMP_CONFIG_RECORD"
  '';
  configured = coreLib.wrapModule {
    inherit pkgs;
    imports = [
      (import ./adapter.nix {
        inputs.llm-agents.packages.${pkgs.stdenv.hostPlatform.system}.omp = fakeUpstream;
      })
    ];
    package = lib.mkForce fakeUpstream;
    preHook = lib.mkBefore "export AGENT_TEST_CREDENTIAL=omp-test-credential";
    agents.skillSources = [ ../../test-fixtures/skill-sources/external ];
    settings.skills = {
      customDirectories = [
        "/tmp/user-omp-skills"
        "/tmp/user-omp-skills"
      ];
      useGitignore = true;
    };
  };
  skillsPath = "${configured.agents.skillSet}/skills";
in
pkgs.runCommand "check-omp-skills"
  {
    nativeBuildInputs = [
      pkgs.jq
      pkgs.yq-go
    ];
  }
  ''
    export HOME="$TMPDIR/home"
    export PI_CODING_AGENT_DIR="$HOME/omp"
    export OMP_CONFIG_RECORD="$TMPDIR/omp-config-path"
    unset AGENT_TEST_CREDENTIAL
    ${lib.getExe configured.wrapper}
    config_path="$(cat "$OMP_CONFIG_RECORD")"
    test -f "$config_path"
    yq -o=json '.' "$config_path" \
      | jq -e --arg skillsPath ${lib.escapeShellArg skillsPath} '
          .skills.customDirectories == ["/tmp/user-omp-skills", $skillsPath]
          and .skills.useGitignore == true
        ' >/dev/null
    touch "$out"
  ''
