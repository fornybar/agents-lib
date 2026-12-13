{
  coreLib,
  packages,
  pkgs,
  ...
}:
let
  inherit (pkgs) lib;
  fakeUpstream = pkgs.writeShellScriptBin "pi" ''
    test "$AGENT_TEST_CREDENTIAL" = pi-test-credential
    printf '%s\n' "$PI_CODING_AGENT_DIR" > "$PI_DIR_RECORD"
    printf '%s\n' "$@" > "$PI_ARGS_RECORD"
  '';
  configured = coreLib.wrapModule {
    inherit pkgs;
    imports = [
      (import ./adapter.nix {
        inputs.llm-agents.packages.${pkgs.stdenv.hostPlatform.system}.pi = fakeUpstream;
      })
    ];
    package = lib.mkForce fakeUpstream;
    preHook = lib.mkBefore "export AGENT_TEST_CREDENTIAL=pi-test-credential";
    bundledExtensions = [ "/tmp/bundled-pi.ts" ];
    mcp.enabled = [ "test-server" ];
    mcp.registry.test-server = {
      transport = "http";
      url = "https://example.com/mcp";
      auth.provider = "test-provider";
    };
    agents.skillSources = [ ../../test-fixtures/skill-sources/external ];
    settings.skills = [
      "/tmp/user-pi-skills"
      "/tmp/user-pi-skills"
    ];
  };
  skillsPath = "${configured.agents.skillSet}/skills";
in
pkgs.runCommand "check-pi-skills" { nativeBuildInputs = [ pkgs.jq ]; } ''
  test "$(id -u)" -ne 0
  export HOME="$TMPDIR/home"
  export XDG_DATA_HOME="$HOME/data"
  export XDG_CACHE_HOME="$HOME/cache"
  export XDG_CONFIG_HOME="$HOME/config"
  export PI_CODING_AGENT_DIR="$HOME/pi"
  export PI_DIR_RECORD="$TMPDIR/pi-agent-dir"
  export PI_ARGS_RECORD="$TMPDIR/pi-args"
  unset AGENT_TEST_CREDENTIAL
  ${lib.getExe configured.wrapper} --no-extensions
  test "$(cat "$PI_ARGS_RECORD")" = "$(printf '%s\n' --extension /tmp/bundled-pi.ts --no-extensions)"
  PI_SUBAGENT_CHILD=1 ${lib.getExe configured.wrapper} --no-session
  test "$(cat "$PI_ARGS_RECORD")" = --no-session
  PI_SUBAGENT_RUNNER_CONFIG=runner ${lib.getExe configured.wrapper} --mode rpc
  test "$(cat "$PI_ARGS_RECORD")" = "$(printf '%s\n' --mode rpc)"
  agent_dir="$(cat "$PI_DIR_RECORD")"
  test "$agent_dir" = "$PI_CODING_AGENT_DIR"
  jq -e '.mcpServers."test-server" | .url == "https://example.com/mcp" and .auth.provider == "test-provider"' "$agent_dir/mcp.json" >/dev/null
  test -f "$agent_dir/settings.json"
  test ! -L "$agent_dir/settings.json"
  test -w "$agent_dir/settings.json"
  jq -e --arg skillsPath ${lib.escapeShellArg skillsPath} '
    .skills == ["/tmp/user-pi-skills", $skillsPath]
  ' "$agent_dir/settings.json" >/dev/null
  touch "$out"
''
