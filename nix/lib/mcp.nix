{ lib }:
let
  omitNulls = lib.filterAttrsRecursive (_: value: value != null);
in
{
  inherit omitNulls;

  renderServers =
    transports:
    lib.mapAttrs (
      _: server:
      let
        render = transports.${server.transport} or (throw "Unsupported MCP transport: ${server.transport}");
      in
      (server.extra or { }) // omitNulls (render server)
    );
}
