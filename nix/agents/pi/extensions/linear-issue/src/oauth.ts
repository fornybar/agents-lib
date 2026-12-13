import type { ProviderConfig } from "@earendil-works/pi-coding-agent";
import {
  authorizeMcp,
  McpOAuthProvider,
  MemoryOAuthStateStore,
  OAuthCallbackServer,
  type McpOAuthState,
} from "@earendil-works/pi-mcp/oauth";

export const linearUrl = "https://mcp.linear.app/mcp";

function credentials(state: McpOAuthState | undefined) {
  if (!state?.tokens?.access_token || !state.tokens.refresh_token)
    throw new Error("Linear did not return an access token and refresh token");
  const {
    oauthState: _oauthState,
    codeVerifier: _codeVerifier,
    ...stored
  } = state;
  return {
    access: state.tokens.access_token,
    refresh: state.tokens.refresh_token,
    expires: state.tokensExpireAt ?? Date.now() + 3600000,
    mcpState: stored,
  };
}

export function linearProvider(serverUrl = linearUrl): ProviderConfig {
  const makeProvider = (
    redirectUrl: string,
    store: MemoryOAuthStateStore,
    onRedirect: (url: URL) => void,
  ) =>
    new McpOAuthProvider({
      serverUrl,
      redirectUrl,
      clientMetadata: { client_name: "Pi Linear issue" },
      store,
      onRedirect,
    });
  const boundedFetch = (input: string | URL, init?: RequestInit) =>
    fetch(input, {
      ...init,
      signal: init?.signal
        ? AbortSignal.any([init.signal, AbortSignal.timeout(15000)])
        : AbortSignal.timeout(15000),
    });
  return {
    oauth: {
      name: "Linear",
      async login(callbacks) {
        const callback = await OAuthCallbackServer.listen({
          path: "/callback",
          timeoutMs: 180000,
        });
        const store = new MemoryOAuthStateStore();
        const provider = makeProvider(callback.redirectUrl, store, (url) =>
          callbacks.onAuth({
            url: url.href,
            instructions:
              "If the callback cannot reach Pi, paste the full redirect URL below.",
          }),
        );
        const flow = {
          serverUrl,
          signal: callbacks.signal,
          fetch: boundedFetch,
        };
        let abort: (() => void) | undefined;
        try {
          if ((await authorizeMcp(provider, flow)) !== "REDIRECT")
            throw new Error("Linear did not provide an authorization URL");
          const expected = new URL(callback.redirectUrl);
          const state = await provider.state();
          const browser = callback.waitForCallback(state, expected.pathname);
          const waits: Promise<{ code: string; iss?: string }>[] = [browser];
          if (callbacks.onManualCodeInput)
            waits.push(
              callbacks.onManualCodeInput().then((value) => {
                const result = new URL(value.trim());
                const code = result.searchParams.get("code");
                if (
                  result.origin !== expected.origin ||
                  result.pathname !== expected.pathname ||
                  result.searchParams.get("state") !== state ||
                  !code
                )
                  throw new Error("Invalid Linear authorization redirect");
                return {
                  code,
                  iss: result.searchParams.get("iss") ?? undefined,
                };
              }),
            );
          if (callbacks.signal)
            waits.push(
              new Promise((_, reject) => {
                abort = () => reject(new Error("Linear sign-in cancelled"));
                if (callbacks.signal!.aborted) abort();
                else
                  callbacks.signal!.addEventListener("abort", abort, {
                    once: true,
                  });
              }),
            );
          const result = await Promise.race(waits);
          await authorizeMcp(provider, {
            ...flow,
            authorizationCode: result.code,
            iss: result.iss,
          });
          return credentials(await store.load());
        } finally {
          if (abort) callbacks.signal?.removeEventListener("abort", abort);
          await callback.close();
        }
      },
      async refreshToken(current, signal) {
        const state = current.mcpState as McpOAuthState | undefined;
        if (state?.serverUrl !== serverUrl || !state.clientInformation)
          throw new Error("Linear sign-in is required");
        const store = new MemoryOAuthStateStore();
        await store.save(state);
        const client = state.clientInformation;
        const redirect =
          "redirect_uris" in client ? client.redirect_uris[0] : undefined;
        if (!redirect) throw new Error("Linear sign-in is required");
        const provider = makeProvider(redirect, store, () => {
          throw new Error("Linear sign-in is required");
        });
        const result = await authorizeMcp(provider, {
          serverUrl,
          signal,
          fetch: boundedFetch,
        });
        if (result !== "AUTHORIZED")
          throw new Error("Linear sign-in is required");
        return credentials(await store.load());
      },
      getApiKey(current) {
        return current.access;
      },
    },
  };
}
