{
  coreLib,
  packages,
  pkgs,
  ...
}:
let
  inherit (pkgs) lib;
  fakeUpstream = pkgs.writeShellScriptBin "opencode" ''
    printf '%s\n' "$OPENCODE_CONFIG_DIR" > "$OPENCODE_DIR_RECORD"
    cp "$OPENCODE_CONFIG" "$OPENCODE_CONFIG_COPY"
  '';
  configured = coreLib.wrapModule {
    inherit pkgs;
    imports = [
      (import ./adapter.nix {
        inputs.llm-agents.packages.${pkgs.stdenv.hostPlatform.system}.opencode = fakeUpstream;
      })
    ];
    package = lib.mkForce fakeUpstream;
    agents.skillSources = [ ../../test-fixtures/skill-sources/external ];
    settings = {
      skills = {
        paths = [
          "/tmp/user-opencode-skills"
          "/tmp/user-opencode-skills"
        ];
        urls = [ "https://example.invalid/skills" ];
      };
      mcp.preserved = {
        type = "local";
        command = [ "/tmp/user-mcp" ];
      };
    };
    mcp = {
      registry.fixture = {
        transport = "stdio";
        command = "${lib.getExe pkgs.hello}";
        args = [ "--version" ];
      };
      enabled = [ "fixture" ];
    };
  };
  skillsPath = "${configured.agents.skillSet}/skills";
in
pkgs.runCommand "check-opencode-skills" { nativeBuildInputs = [ pkgs.jq ]; } ''
  export HOME="$TMPDIR/home"
  export OPENCODE_CONFIG_DIR="$HOME/user-opencode"
  mkdir -p "$OPENCODE_CONFIG_DIR"
  export OPENCODE_DIR_RECORD="$TMPDIR/opencode-config-dir"
  export OPENCODE_CONFIG_COPY="$TMPDIR/upstream-opencode.json"
  unset OPENCODE_CONFIG
  ${lib.getExe configured.wrapper}
  test "$(cat "$OPENCODE_DIR_RECORD")" = "$OPENCODE_CONFIG_DIR"
  jq -e \
    --arg skillsPath ${lib.escapeShellArg skillsPath} \
    --arg fixtureCommand ${lib.escapeShellArg (lib.getExe pkgs.hello)} '
      .skills.paths == ["/tmp/user-opencode-skills", $skillsPath]
      and .skills.urls == ["https://example.invalid/skills"]
      and .mcp.preserved.command == ["/tmp/user-mcp"]
      and .mcp.fixture.type == "local"
      and .mcp.fixture.command == [$fixtureCommand, "--version"]
    ' "$OPENCODE_CONFIG_COPY" >/dev/null
  touch "$out"
''
