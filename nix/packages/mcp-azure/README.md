# `mcp-azure` package

Provides the official Azure MCP Server from Nixpkgs' `azure-mcp`, run natively
without `npx`.

The shared registry offers it to every wrapper as the `azure` server, disabled
by default. It runs over stdio with Azure Identity (normally the `az login`
session), namespace mode, and `--read-only`. Microsoft telemetry is disabled.

```nix
(agents-lib.packages.${pkgs.stdenv.hostPlatform.system}.omp.configuration.apply {
  mcp.enabled = [ "azure" ];
}).wrapper
```

Authenticate and select a subscription first:

```bash
az login
az account set --subscription <subscription-id>
```

For write access, define a separate server without `--read-only` after
reviewing its Azure RBAC scope.

The official Azure Skills plugin is not enabled: MCP access does not need it,
and it bundles broad deployment workflows.
