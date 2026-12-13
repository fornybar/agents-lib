{ ... }:
{
  # Official Microsoft Learn MCP Server: remote read-only documentation
  # search (microsoft_docs_search, microsoft_docs_fetch,
  # microsoft_code_sample_search). Anonymous streamable HTTP; no auth.
  mcp.registry.microsoft-learn = {
    transport = "http";
    url = "https://learn.microsoft.com/api/mcp";
  };
}
