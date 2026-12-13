import { McpClient, StreamableHttpTransport } from "@earendil-works/pi-mcp";
import { linearUrl } from "./oauth.ts";

export class LinearUnavailableError extends Error {}

export class LinearMcp {
  private readonly getToken: () => Promise<string | undefined>;
  private readonly serverUrl: string;

  constructor(
    getToken: () => Promise<string | undefined>,
    serverUrl = linearUrl,
  ) {
    this.getToken = getToken;
    this.serverUrl = serverUrl;
  }

  async call(
    operation: string,
    args: Record<string, unknown>,
    options: {
      signal?: AbortSignal;
      dispatchSignal?: AbortSignal;
      timeout?: number;
    } = {},
  ) {
    const client = new McpClient({
      name: "pi-linear-issue",
      version: "1.0.0",
      requestTimeoutMs: options.timeout ?? 10000,
    });
    const unavailable = () =>
      new LinearUnavailableError("Linear requires sign-in; run /login linear");
    try {
      options.dispatchSignal?.throwIfAborted();
      const token = await this.getToken();
      if (!token) throw unavailable();
      await client.connect(
        new StreamableHttpTransport({
          url: this.serverUrl,
          authProvider: {
            token: this.getToken,
            onUnauthorized: async (context) => {
              const updated = await this.getToken();
              if (!updated || updated === context.token) throw unavailable();
            },
          },
          openGetStream: false,
        }),
      );
      options.dispatchSignal?.throwIfAborted();
      return await client.callTool(operation, args, {
        signal: options.signal,
        timeoutMs: options.timeout ?? 10000,
      });
    } catch (error) {
      if (error instanceof LinearUnavailableError) throw error;
      if (options.signal?.aborted || options.dispatchSignal?.aborted)
        throw error;
      throw new Error("Linear MCP request failed; retry /linear");
    } finally {
      await client.close();
    }
  }
}
