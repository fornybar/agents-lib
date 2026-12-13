{ inputs }:
{
  config,
  lib,
  wlib,
  ...
}:
let
  jsonFmt = config.pkgs.formats.json { };
  mcp = import ../../lib/mcp.nix { inherit lib; };

  oauth =
    auth:
    let
      scope = lib.concatStringsSep " " (auth.scopes or [ ]);
      raw = mcp.omitNulls {
        clientId = auth.clientId or null;
        clientSecret = auth.clientSecret or null;
        scope = if scope == "" then null else scope;
      };
    in
    lib.optionalAttrs (auth != null && raw != { }) {
      oauth = raw;
    };

  transport = {
    stdio = server: {
      type = "stdio";
      command = server.command or null;
      args = server.args or [ ];
      env = server.env or { };
      cwd = server.cwd or null;
    };

    http =
      server:
      {
        type = server.transport;
        url = server.url or null;
        headers = server.headers or { };
      }
      // oauth (server.auth or null)
      // lib.optionalAttrs ((server.auth.provider or null) != null) {
        auth.provider = server.auth.provider;
      };

    sse = _: throw "Pi does not support SSE MCP servers; use streamable HTTP instead.";
  };

  skillSet = config.agents.skillSet;
  hasSkillSet = skillSet != null;

  mcpSettings = {
    mcpServers = mcp.renderServers transport config.mcp.active;
  };

  generatedSettings = {
    skills = lib.unique (
      (config.settings.skills or [ ]) ++ lib.optional hasSkillSet "${skillSet}/skills"
    );
  };

  settings = config.settings // mcp.omitNulls generatedSettings;
  system = config.pkgs.stdenv.hostPlatform.system;
in
{
  _class = "wrapper";

  imports = [
    ../../mcp/schema.nix
    ../../skills/module.nix
    ./extensions/module.nix
  ];

  options = {
    bundledExtensions = lib.mkOption {
      type = lib.types.listOf lib.types.str;
      default = [ ];
      description = "Extensions loaded explicitly for root Pi sessions.";
    };

    models = lib.mkOption {
      type = jsonFmt.type;
      default = { };
      description = ''
        Pi models configuration installed at ~/.pi/agent/models.json.
        Corresponds directly to structure of models.json (providers, model
        lists, base URLs, etc.). File is Nix-managed, not merged with local
        overrides.
      '';
    };

    settings = lib.mkOption {
      type = jsonFmt.type;
      default = { };
      description = ''
        Pi settings configuration written to ~/.pi/agent/settings.json.
        Use settings.packages = [ ... ] to declare Pi extension packages and
        settings.skills = [ ... ] for extra local skill paths; enabled repo
        skills are appended automatically.
        Pi handles package install/update on launch.
      '';
    };

    "settings.json" = lib.mkOption {
      type = wlib.types.file config.pkgs;
      default.path = jsonFmt.generate "settings.json" settings;
      description = "Generated settings.json copied to ~/.pi/agent/settings.json.";
    };

    "models.json" = lib.mkOption {
      type = wlib.types.file config.pkgs;
      default.path = jsonFmt.generate "models.json" config.models;
      description = "Generated models.json installed at ~/.pi/agent/models.json.";
    };

    "mcp.json" = lib.mkOption {
      type = wlib.types.file config.pkgs;
      default.path = jsonFmt.generate "mcp.json" mcpSettings;
      description = "Generated native MCP config copied to $PI_CODING_AGENT_DIR/mcp.json.";
    };
  };

  config = {
    package = inputs.llm-agents.packages.${system}.pi;

    # Needed for Pi package install/update.
    extraPackages = [
      config.pkgs.jq
      config.pkgs.nodejs
    ];

    preHook = ''
      if [ "$(id -u)" -eq 0 ]; then
        echo "pi must not run as root; it writes state under \$PI_CODING_AGENT_DIR" >&2
        exit 1
      fi

      # Keep npm state outside Nix store.
      npm_prefix="''${XDG_DATA_HOME:-$HOME/.local/share}/npm"
      npm_cache="''${XDG_CACHE_HOME:-$HOME/.cache}/npm"
      npm_userconfig="''${XDG_CONFIG_HOME:-$HOME/.config}/npm/npmrc"

      mkdir -p "$npm_prefix" "$npm_cache" "$(dirname "$npm_userconfig")"
      export NPM_CONFIG_PREFIX="$npm_prefix"
      export NPM_CONFIG_CACHE="$npm_cache"
      export NPM_CONFIG_USERCONFIG="$npm_userconfig"
      export PATH="$NPM_CONFIG_PREFIX/bin:$PATH"

      agent_dir="''${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}"
      export PI_CODING_AGENT_DIR="$agent_dir"
      mkdir -p "$agent_dir"

      # Pi mutates models.json and settings.json in place (config migrations,
      # package install, etc.), so they must be writable real files rather
      # than symlinks into the read-only Nix store.
      models_target="$agent_dir/models.json"
      install -m 644 ${toString config."models.json".path} "$models_target"

      settings_target="$agent_dir/settings.json"
      install -m 644 ${toString config."settings.json".path} "$settings_target"

      install -m 644 ${toString config."mcp.json".path} "$agent_dir/mcp.json"

      case "''${1:-}" in
        install|remove|uninstall|update|list|config|auth|mcp)
          exec ${lib.getExe config.package} "$@"
          ;;
      esac

      if [ "''${PI_SUBAGENT_CHILD:-}" != 1 ] && [ -z "''${PI_SUBAGENT_RUNNER_CONFIG:-}" ]; then
        set -- ${
          lib.escapeShellArgs (
            lib.concatMap (extension: [
              "--extension"
              extension
            ]) config.bundledExtensions
          )
        } "$@"
      fi
    '';
  };
}
