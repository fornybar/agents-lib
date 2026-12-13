{ inputs }:
{
  config,
  lib,
  wlib,
  ...
}:
let
  yamlFmt = config.pkgs.formats.yaml { };
  jsonFmt = config.pkgs.formats.json { };
  mcp = import ../../lib/mcp.nix { inherit lib; };

  oauth =
    auth:
    let
      scope = lib.concatStringsSep " " (auth.scopes or [ ]);
      raw = mcp.omitNulls {
        clientId = auth.clientId or null;
        clientSecret = auth.clientSecret or null;
        grantType = auth.grantType or null;
        scope = if scope == "" then null else scope;
      };
    in
    lib.optionalAttrs (auth != null && raw != { }) {
      auth = "oauth";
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
      // oauth (server.auth or null);

    sse = transport.http;
  };

  skillSet = config.agents.skillSet;
  hasSkillSet = skillSet != null;

  mcpEnabled = config.mcp.active != { };

  mcpSettings = lib.optionalAttrs mcpEnabled {
    mcpServers = mcp.renderServers transport config.mcp.active;
  };

  existingSkills = config.settings.skills or { };
  existingCustomDirectories = existingSkills.customDirectories or [ ];
  generatedSkills = lib.optionalAttrs (hasSkillSet || existingCustomDirectories != [ ]) {
    skills = existingSkills // {
      customDirectories = lib.unique (
        existingCustomDirectories ++ lib.optional hasSkillSet "${skillSet}/skills"
      );
    };
  };

  settings = config.settings // generatedSkills;

  system = config.pkgs.stdenv.hostPlatform.system;
in
{
  _class = "wrapper";

  imports = [
    ../../mcp/schema.nix
    ../../skills/module.nix
  ];

  options = {
    models = lib.mkOption {
      type = yamlFmt.type;
      default = { };
      description = ''
        Oh My Pi models configuration installed at ~/.omp/agent/models.yml.
        Corresponds directly to the structure of models.yml (providers, model
        lists, base URLs, etc.).
      '';
    };

    settings = lib.mkOption {
      type = yamlFmt.type;
      default = { };
      description = ''
        Oh My Pi settings passed as a runtime config overlay. Mirrors the keys
        shown by `omp config list`. Enabled repo skills are appended to
        skills.customDirectories automatically.
      '';
    };

    "config.yml" = lib.mkOption {
      type = wlib.types.file config.pkgs;
      default.path = yamlFmt.generate "config.yml" settings;
      description = "Generated config.yml passed to omp with --config.";
    };

    "models.yml" = lib.mkOption {
      type = wlib.types.file config.pkgs;
      default.path = yamlFmt.generate "models.yml" config.models;
      description = "Generated models.yml installed at ~/.omp/agent/models.yml.";
    };

    "mcp.json" = lib.mkOption {
      type = wlib.types.file config.pkgs;
      default.path = jsonFmt.generate "mcp.json" mcpSettings;
      description = ''
        Generated mcp.json copied to ~/.omp/agent/mcp.json when mcp.enabled is
        non-empty. The wrapper removes this file when MCP is disabled because
        omp auto-discovers it.
      '';
    };
  };

  config = {
    package = inputs.llm-agents.packages.${system}.omp;

    env.OTEL_SDK_DISABLED = lib.mkForce "true";

    flags = {
      "--config" = toString config."config.yml".path;
    };

    preHook = ''
      agent_dir="''${PI_CODING_AGENT_DIR:-$HOME/.omp/agent}"
      export PI_CODING_AGENT_DIR="$agent_dir"
      mkdir -p "$agent_dir"

      # omp reads models.yml from the agent directory and may migrate it in
      # place, so it must be a writable real file rather than a symlink into
      # the read-only Nix store. Settings are passed as a runtime overlay via
      # --config so user changes to config.yml persist.
      install -m 644 ${toString config."models.yml".path} "$agent_dir/models.yml"
      ${
        if mcpEnabled then
          ''install -m 644 ${toString config."mcp.json".path} "$agent_dir/mcp.json"''
        else
          ''rm -f "$agent_dir/mcp.json"''
      }

    '';
  };
}
