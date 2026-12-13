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
      raw = mcp.omitNulls {
        clientId = auth.clientId or null;
        callbackPort = auth.callbackPort or null;
        authServerMetadataUrl = auth.authServerMetadataUrl or null;
        scopes =
          let
            s = auth.scopes or [ ];
          in
          if s == [ ] then null else s;
      };
    in
    lib.optionalAttrs (auth != null && raw != { }) { oauth = raw; };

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

  hasMcp = config.mcp.active != { };

  mcpSettings = lib.optionalAttrs hasMcp {
    mcpServers = mcp.renderServers transport config.mcp.active;
  };

  skillSet = config.agents.skillSet;
  hasSkillSet = skillSet != null;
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
        Claude Code settings JSON passed via --settings.
      '';
    };

    addDirs = lib.mkOption {
      type = lib.types.listOf (lib.types.either lib.types.path lib.types.str);
      default = [ ];
      description = ''
        Directories passed as repeated --add-dir flags.
      '';
    };

    "settings.json" = lib.mkOption {
      type = wlib.types.file config.pkgs;
      default.path = jsonFmt.generate "settings.json" config.settings;
      description = "Generated Claude Code settings file.";
    };

    "mcp.json" = lib.mkOption {
      type = wlib.types.file config.pkgs;
      default.path = jsonFmt.generate "mcp.json" mcpSettings;
      description = "Generated Claude Code MCP config file.";
    };
  };

  config = {
    package = inputs.llm-agents.packages.${config.pkgs.stdenv.hostPlatform.system}.claude-code;
    binName = lib.mkDefault "claude";

    env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = lib.mkForce "1";
    env.DO_NOT_TRACK = lib.mkForce "1";

    flags = lib.mkMerge [
      {
        "--add-dir" = lib.unique (
          map toString config.addDirs ++ lib.optional hasSkillSet (toString skillSet)
        );
      }

      (lib.mkIf (config.settings != { }) {
        "--settings" = toString config."settings.json".path;
      })

      (lib.mkIf hasMcp {
        "--mcp-config" = toString config."mcp.json".path;
      })
    ];
  };
}
