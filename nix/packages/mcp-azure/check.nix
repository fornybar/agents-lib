{ package, pkgs, ... }:
let
  azureMcp = package;
in
pkgs.runCommand "check-azure-mcp"
  {
    nativeBuildInputs = [
      azureMcp
      pkgs.jq
    ];
  }
  ''
    set -eu

    # Remote builders (e.g. nixbuild.net) run without $HOME; the .NET
    # runtime inside azure-mcp aborts when it cannot resolve UserProfile.
    export HOME="$TMPDIR"

    mcpOutput="$TMPDIR/azure-mcp-output.jsonl"
    coproc AZURE_MCP {
      AZURE_MCP_COLLECT_TELEMETRY_MICROSOFT=false azure-mcp server start --mode namespace --read-only
    }
    mcpInput="''${AZURE_MCP[1]}"
    mcpOutputFd="''${AZURE_MCP[0]}"
    mcpPid="$AZURE_MCP_PID"

    printf '%s\n' \
      '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"azure-mcp-check","version":"1"}}}' \
      '{"jsonrpc":"2.0","method":"notifications/initialized","params":{}}' \
      '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"monitor","arguments":{"intent":"list instrumentation learning resources","command":"monitor_instrumentation_get-learning-resource","parameters":{}}}}' \
      >&"$mcpInput"

    deadline=$((SECONDS + 30))
    while (( SECONDS < deadline )); do
      if IFS= read -r -t 1 -u "$mcpOutputFd" line; then
        printf '%s\n' "$line" >> "$mcpOutput"
        if jq -s -e 'any(.[]; .id == 1) and any(.[]; .id == 2)' "$mcpOutput" >/dev/null; then
          break
        fi
      elif ! kill -0 "$mcpPid" 2>/dev/null; then
        break
      fi
    done

    kill "$mcpPid" 2>/dev/null || true
    wait "$mcpPid" 2>/dev/null || true

    if ! jq -s -e 'any(.[]; .id == 1) and any(.[]; .id == 2)' "$mcpOutput" >/dev/null; then
      echo "Azure MCP did not return both responses within 30 seconds" >&2
      cat "$mcpOutput" >&2
      exit 1
    fi

    jq -e 'select(.id == 1) | .result.serverInfo.name == "Azure MCP Server"' "$mcpOutput" >/dev/null

    jq -e '
      select(.id == 2)
      | .result.content[]
      | select(.type == "text")
      | .text
      | fromjson
      | .results.resources
      | contains([
          "api-reference/dotnet/AddOpenTelemetry.md",
          "examples/dotnet/aspnetcore-setup.md",
          "examples/nodejs/express-setup.md"
        ])
    ' "$mcpOutput" >/dev/null

    touch "$out"
  ''
