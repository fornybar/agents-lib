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
    lib.optionalAttrs (auth != null && raw != { }) { oauth = raw; };

  transport = {
    stdio = server: {
      type = "local";
      command = [ server.command ] ++ (server.args or [ ]);
      environment = server.env or { };
    };

    http =
      server:
      {
        type = "remote";
        url = server.url or null;
        headers = server.headers or { };
      }
      // oauth (server.auth or null);

    sse = transport.http;
  };

  mcpSettings = lib.optionalAttrs (config.mcp.active != { }) {
    mcp = mcp.renderServers transport config.mcp.active;
  };

  skillSet = config.agents.skillSet;
  hasSkillSet = skillSet != null;

  existingSkills = config.settings.skills or { };
  existingSkillPaths = existingSkills.paths or [ ];
  generatedSkills = lib.optionalAttrs (hasSkillSet || existingSkillPaths != [ ]) {
    skills = existingSkills // {
      paths = lib.unique (existingSkillPaths ++ lib.optional hasSkillSet "${skillSet}/skills");
    };
  };

  settings = lib.recursiveUpdate (
    config.settings // { "$schema" = "https://opencode.ai/config.json"; } // generatedSkills
  ) mcpSettings;
in
{
  _class = "wrapper";

  imports = [
    ../../mcp/schema.nix
    ../../skills/module.nix
  ];

  options = {
    settings = lib.mkOption {
      type = jsonFmt.type;
      default = { };
      description = ''
        Configuration of opencode.
        See https://opencode.ai/docs/config/
      '';
    };

    "opencode.json" = lib.mkOption {
      type = wlib.types.file config.pkgs;
      default.path = jsonFmt.generate "opencode.json" settings;
      description = "opencode.json configuration file.";
    };
  };

  config = {
    package = inputs.llm-agents.packages.${config.pkgs.stdenv.hostPlatform.system}.opencode;
    # OpenCode loads this before project opencode.json. Skill paths live in the
    # generated config so a user-provided OPENCODE_CONFIG_DIR remains untouched.
    env.OPENCODE_CONFIG = toString config."opencode.json".path;
    env.OTEL_SDK_DISABLED = lib.mkForce "true";
    # opencode's OTLP module reads the endpoint directly and ignores
    # OTEL_SDK_DISABLED; an empty endpoint disables its log and trace exporters.
    env.OTEL_EXPORTER_OTLP_ENDPOINT = lib.mkForce "";
    # Hard gate; unlike settings.share a project opencode.json cannot override it.
    env.OPENCODE_DISABLE_SHARE = lib.mkForce "true";
  };
}
