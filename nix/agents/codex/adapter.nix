{ inputs }:
{
  config,
  lib,
  wlib,
  ...
}:
let
  tomlFmt = config.pkgs.formats.toml { };
  mcp = import ../../lib/mcp.nix { inherit lib; };

  oauth =
    auth:
    let
      scopes = auth.scopes or [ ];
      raw = mcp.omitNulls {
        scopes = if scopes == [ ] then null else scopes;
        oauth_resource = auth.resource or null;
      };
    in
    if auth == null || raw == { } then { } else raw;

  transport = {
    stdio = server: {
      command = server.command or null;
      args = server.args or [ ];
      env = server.env or { };
      env_vars = server.envVars or [ ];
      cwd = server.cwd or null;
    };

    http =
      server:
      {
        url = server.url or null;
        http_headers = server.headers or { };
      }
      // oauth (server.auth or null);

    sse =
      _:
      throw "Codex MCP renderer: SSE servers unsupported by Codex; use transport = \"http\" or disable this server for Codex.";
  };

  mcpSettings = lib.optionalAttrs (config.mcp.active != { }) {
    mcp_servers = mcp.renderServers transport config.mcp.active;
  };

  settings = lib.recursiveUpdate config.settings mcpSettings;

  skillSet = config.agents.skillSet;
  hasSkillSet = skillSet != null;

  skillActivation = config.pkgs.writeShellScript "codex-skills" ''
    set -eu

    codex_home="''${CODEX_HOME:-''${HOME:?HOME must be set when CODEX_HOME is unset}/.codex}"
    skills_dir="$codex_home/skills"
    skill_path="$skills_dir/${config.skillLinkName}"

    is_managed_skill_link() {
      [ -L "$1" ] || return 1
      case "$(${lib.getExe' config.pkgs.coreutils "readlink"} -- "$1")" in
        /nix/store/*-${config.agents.skillSetName}/skills) return 0 ;;
        *) return 1 ;;
      esac
    }

    if [ -e "$codex_home" ] || [ -L "$codex_home" ]; then
      if [ ! -d "$codex_home" ]; then
        echo "Refusing to use non-directory CODEX_HOME $codex_home" >&2
        exit 1
      fi
    else
      ${
        if hasSkillSet then
          ''
            ${lib.getExe' config.pkgs.coreutils "mkdir"} -p -- "$codex_home"
          ''
        else
          ''
            exit 0
          ''
      }
    fi

    if [ -e "$skills_dir" ] || [ -L "$skills_dir" ]; then
      if [ ! -d "$skills_dir" ] || [ -L "$skills_dir" ]; then
        echo "Refusing to use non-directory Codex skills root $skills_dir" >&2
        exit 1
      fi
    else
      ${
        if hasSkillSet then
          ''
            ${lib.getExe' config.pkgs.coreutils "mkdir"} -p -- "$skills_dir"
          ''
        else
          ''
            exit 0
          ''
      }
    fi

    # Lock the stable parent inode. This avoids a persistent lock path and
    # serializes validation plus atomic replacement for this CODEX_HOME.
    exec 9<"$skills_dir"
    ${lib.getExe' config.pkgs.util-linux "flock"} 9

    if [ -e "$skill_path" ] || [ -L "$skill_path" ]; then
      if ! is_managed_skill_link "$skill_path"; then
        echo "Refusing to replace unmanaged Codex skill path $skill_path" >&2
        exit 1
      fi
    fi

    ${
      if hasSkillSet then
        ''
          temp_dir="$(${lib.getExe' config.pkgs.coreutils "mktemp"} -d "$skills_dir/.${config.skillLinkName}.XXXXXX")"
          trap '${lib.getExe' config.pkgs.coreutils "rm"} -rf -- "$temp_dir"' EXIT HUP INT TERM
          ${lib.getExe' config.pkgs.coreutils "ln"} -s -- ${lib.escapeShellArg "${skillSet}/skills"} "$temp_dir/${config.skillLinkName}"
          ${lib.getExe' config.pkgs.coreutils "mv"} --force --no-target-directory \
            "$temp_dir/${config.skillLinkName}" "$skill_path"
          ${lib.getExe' config.pkgs.coreutils "rmdir"} -- "$temp_dir"
          trap - EXIT HUP INT TERM
        ''
      else
        ''
          if is_managed_skill_link "$skill_path"; then
            ${lib.getExe' config.pkgs.coreutils "rm"} -- "$skill_path"
          fi
        ''
    }

    exec 9>&-
  '';

  # Codex has no --config-file flag. It parses each --config right-hand side as
  # a TOML value, so JSON is insufficient for arrays containing inline tables.
  tomlKey = key: if builtins.match "[A-Za-z0-9_-]+" key != null then key else builtins.toJSON key;
  toTomlValue =
    value:
    let
      type = builtins.typeOf value;
    in
    if type == "bool" then
      if value then "true" else "false"
    else if type == "int" || type == "float" then
      toString value
    else if type == "string" || type == "path" then
      builtins.toJSON (toString value)
    else if type == "list" then
      "[${lib.concatMapStringsSep ", " toTomlValue value}]"
    else if type == "set" && !lib.isDerivation value then
      "{ ${
        lib.concatMapStringsSep ", " (name: "${tomlKey name} = ${toTomlValue value.${name}}") (
          builtins.attrNames value
        )
      } }"
    else
      throw "Codex config cannot serialize ${type} as a TOML value";
  mkConfigFlags = lib.mapAttrsToList (name: value: "${tomlKey name}=${toTomlValue value}");

  system = config.pkgs.stdenv.hostPlatform.system;
in
{
  _class = "wrapper";

  imports = [
    ../../mcp/schema.nix
    ../../skills/module.nix
  ];

  options = {
    skillLinkName = lib.mkOption {
      type = lib.types.strMatching "[A-Za-z0-9_-][A-Za-z0-9._-]*";
      default = "agent-skills";
      description = "Name of the managed skill-set symlink under $CODEX_HOME/skills.";
    };

    settings = lib.mkOption {
      type = tomlFmt.type;
      default = { };
      description = ''
        Configuration of codex.
        See https://developers.openai.com/codex/config-reference
      '';
    };

    "config.toml" = lib.mkOption {
      type = wlib.types.file config.pkgs;
      default.path = tomlFmt.generate "config.toml" settings;
      description = "codex config.toml configuration file.";
    };
  };

  config =
    let
      package = inputs.llm-agents.packages.${system}.codex;
      configArgs = lib.concatMap (value: [
        "--config"
        value
      ]) (mkConfigFlags settings);
    in
    {
      inherit package;

      passthru = {
        codexSkillActivation = skillActivation;
        codexConfigArgs = configArgs;
      };

      preHook = ''
        # Codex 0.145.0 recursively scans this deprecated compatibility root
        # and follows its directory symlinks. Keep one Codex-only bundle link;
        # the pinned behavior and generated dispatch are regression-tested.
        # Never mutate shared ~/.agents/skills; Pi and OpenCode also scan it.
        # Helper's is_managed_skill_link accepts only Nix bundles named
        # ${config.agents.skillSetName}/skills.
        ${skillActivation}

        codex_config_args=(${lib.escapeShellArgs configArgs})
        # Codex subcommands parse their own configuration flags. Put generated
        # settings after subcommand so exec/review/debug use configured providers.
        case "''${1-}" in
          exec|e|review|debug|features)
            subcommand="$1"
            shift
            exec ${lib.getExe package} "$subcommand" "''${codex_config_args[@]}" "$@"
            ;;
          *)
            exec ${lib.getExe package} "''${codex_config_args[@]}" "$@"
            ;;
        esac
      '';
    };
}
