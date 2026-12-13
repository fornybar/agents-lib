{
  coreLib,
  packages,
  pkgs,
  ...
}:
let
  inherit (pkgs) lib;
  configuration = packages.codex.configuration;
  default = configuration.apply { };
  additive = configuration.apply {
    mcp.registry.fixture = {
      transport = "stdio";
      command = "/tmp/fixture";
    };
    mcp.enabled = [ "fixture" ];
  };
  empty = configuration.apply { mcp.enabled = lib.mkForce [ ]; };
  azure = configuration.apply { mcp.enabled = [ "azure" ]; };
  serialization = configuration.apply {
    settings = {
      model = lib.mkForce ''quote"slash\\newline\n'';
      project_root_markers = [
        ".git"
        "flake.nix"
      ];
      skills.config = [
        {
          enabled = false;
          path = "/tmp/disabled skill/SKILL.md";
        }
      ];
      mcp_servers."server.with.dot" = {
        command = "echo";
        args = [ "hello world" ];
        env.NESTED = "value";
      };
    };
  };
  expected = lib.unique default.mcp.enabled;
  envVars = lib.mapAttrs (_: server: server.envVars) (
    lib.filterAttrs (_: server: server ? envVars) default.mcp.active
  );
  list = name: configured: ''
    mkdir -p "$TMPDIR/${name}/home" "$TMPDIR/${name}/codex"
    HOME="$TMPDIR/${name}/home" CODEX_HOME="$TMPDIR/${name}/codex" \
      timeout --kill-after=5s 30s ${lib.getExe configured.package} \
      ${lib.escapeShellArgs configured.passthru.codexConfigArgs} mcp list --json > "$TMPDIR/${name}.json"
  '';
  names = name: expectedNames: ''
    jq -e --argjson expected ${lib.escapeShellArg (builtins.toJSON expectedNames)} \
      'type == "array" and (map(.name) | sort) == ($expected | sort) and all(.[]; .enabled == true)' \
      "$TMPDIR/${name}.json" > /dev/null
  '';
in
pkgs.runCommand "check-codex-mcp"
  {
    nativeBuildInputs = [
      pkgs.coreutils
      pkgs.jq
    ];
  }
  ''
    set -eu

    ${list "default" default}
    ${names "default" expected}
    ${list "additive" additive}
    ${names "additive" (expected ++ [ "fixture" ])}
    jq -e 'map(select(.name == "fixture")) | length == 1 and .[0].transport.type == "stdio" and .[0].transport.command == "/tmp/fixture"' \
      "$TMPDIR/additive.json" > /dev/null
    mkdir -p "$TMPDIR/precedence/home" "$TMPDIR/precedence/codex"
    cat > "$TMPDIR/precedence/codex/config.toml" <<'TOML'
    [mcp_servers.fixture]
    command = "/tmp/from-file"
    startup_timeout_sec = 27
    [mcp_servers.saved]
    command = "/tmp/saved"
    TOML
    HOME="$TMPDIR/precedence/home" CODEX_HOME="$TMPDIR/precedence/codex" \
      timeout --kill-after=5s 30s ${lib.getExe additive.package} \
      ${lib.escapeShellArgs additive.passthru.codexConfigArgs} \
      mcp list --json > "$TMPDIR/generated-precedence.json"
    ${names "generated-precedence" (
      expected
      ++ [
        "fixture"
        "saved"
      ]
    )}
    jq -e '
      (map(select(.name == "fixture")) | .[0].transport.command == "/tmp/fixture" and .[0].startup_timeout_sec == 27)
      and (map(select(.name == "saved")) | .[0].transport.command == "/tmp/saved")
    ' "$TMPDIR/generated-precedence.json" > /dev/null
    HOME="$TMPDIR/precedence/home" CODEX_HOME="$TMPDIR/precedence/codex" \
      timeout --kill-after=5s 30s ${lib.getExe additive.package} \
      ${lib.escapeShellArgs additive.passthru.codexConfigArgs} \
      --config 'mcp_servers.fixture.command="/tmp/from-user"' \
      mcp list --json > "$TMPDIR/precedence.json"
    ${names "precedence" (
      expected
      ++ [
        "fixture"
        "saved"
      ]
    )}
    jq -e '
      (map(select(.name == "fixture")) | .[0].transport.command == "/tmp/from-user" and .[0].startup_timeout_sec == 27)
      and (map(select(.name == "saved")) | .[0].transport.command == "/tmp/saved")
    ' "$TMPDIR/precedence.json" > /dev/null
    ${list "empty" empty}
    jq -e '. == []' "$TMPDIR/empty.json" > /dev/null
    ${list "serialization" serialization}
    ${names "serialization" (expected ++ [ "server.with.dot" ])}
    jq -e '
      map(select(.name == "server.with.dot"))
      | length == 1
        and .[0].transport.type == "stdio"
        and .[0].transport.command == "echo"
        and .[0].transport.args == ["hello world"]
        and .[0].transport.env == { NESTED: "value" }
    ' "$TMPDIR/serialization.json" > /dev/null

    jq -e --argjson envVars ${lib.escapeShellArg (builtins.toJSON envVars)} '
      . as $servers
      | all($envVars | to_entries[]; .key as $name | .value as $vars
        | $servers | map(select(.name == $name)) | .[0].transport.env_vars == $vars)
    ' "$TMPDIR/default.json" > /dev/null

    ${lib.optionalString (packages ? mcp-azure) ''
      ${list "azure" azure}
      ${names "azure" (expected ++ [ "azure" ])}
      jq -e --arg command ${lib.escapeShellArg (lib.getExe packages.mcp-azure)} '
        map(select(.name == "azure"))
        | length == 1
          and .[0].transport.type == "stdio"
          and .[0].transport.command == $command
          and .[0].transport.args == ["server", "start", "--mode", "namespace", "--read-only"]
          and .[0].transport.env.AZURE_MCP_COLLECT_TELEMETRY_MICROSOFT == "false"
      ' "$TMPDIR/azure.json" > /dev/null
    ''}

    touch "$out"
  ''
