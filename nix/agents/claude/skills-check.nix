{
  coreLib,
  packages,
  pkgs,
  ...
}:
let
  inherit (pkgs) lib;
  package = packages.claude;
  configure =
    extra:
    package.configuration.apply (
      {
        package = lib.mkForce (
          pkgs.writeShellScriptBin "claude" ''
            printf '%s\0' "$@" > "$CLAUDE_ARGV_FILE"
          ''
        );
        preHook = lib.mkForce "";
        agents.skillSources = [ ../../test-fixtures/skill-sources/external ];
      }
      // extra
    );
  base = configure { };
  skillRoot = toString base.agents.skillSet;
  configured = configure {
    addDirs = [
      "/tmp/user-claude-dir"
      skillRoot
      "/tmp/user-claude-dir"
    ];
  };
in
pkgs.runCommand "check-claude-skills" { } ''
  export HOME="$TMPDIR/home"
  mkdir -p "$HOME"

  check_add_dirs() {
    local argv_file="$1"
    local expected_file="$2"
    local -a argv
    local i
    mapfile -d "" -t argv < "$argv_file"
    : > "$argv_file.add-dirs"
    for ((i = 0; i < ''${#argv[@]}; i++)); do
      if [[ "''${argv[i]}" == --add-dir ]]; then
        if ((i + 1 >= ''${#argv[@]})); then
          echo "--add-dir has no value" >&2
          exit 1
        fi
        printf '%s\n' "''${argv[i + 1]}" >> "$argv_file.add-dirs"
        ((i += 1))
      fi
    done
    diff -u "$expected_file" "$argv_file.add-dirs"
  }

  CLAUDE_ARGV_FILE="$TMPDIR/base.argv" ${base.wrapper}/bin/claude
  printf '%s\n' ${lib.escapeShellArg skillRoot} > "$TMPDIR/base.expected"
  check_add_dirs "$TMPDIR/base.argv" "$TMPDIR/base.expected"

  CLAUDE_ARGV_FILE="$TMPDIR/configured.argv" ${configured.wrapper}/bin/claude
  printf '%s\n' /tmp/user-claude-dir ${lib.escapeShellArg skillRoot} > "$TMPDIR/configured.expected"
  check_add_dirs "$TMPDIR/configured.argv" "$TMPDIR/configured.expected"

  touch "$out"
''
