import { spawn } from "node:child_process";
import { join } from "node:path";
import {
  getAgentDir,
  ModelRuntime,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { linearProvider } from "./oauth.ts";

export const openUrl = (url: string) =>
  new Promise<boolean>((resolve) => {
    const [command, args] =
      process.platform === "darwin"
        ? ["open", [url]]
        : process.platform === "win32"
          ? ["rundll32", ["url.dll,FileProtocolHandler", url]]
          : ["xdg-open", [url]];
    const child = spawn(command, args, { detached: true, stdio: "ignore" });
    child.once("error", () => resolve(false));
    child.once("exit", (code) => resolve(code === 0));
    child.unref();
  });

export async function signInLinear(
  ctx: ExtensionContext,
  serverUrl: string,
  signal: AbortSignal,
): Promise<boolean> {
  const controller = new AbortController();
  const combined = AbortSignal.any([signal, controller.signal]);
  try {
    const runtime = await ModelRuntime.create({
      authPath: join(getAgentDir(), "auth.json"),
      modelsPath: null,
      refreshOnCreate: false,
      signal: combined,
    });
    runtime.registerProvider("linear", linearProvider(serverUrl));
    let authorizationUrl = "";
    await runtime.login("linear", "oauth", {
      signal: combined,
      notify(event) {
        if (event.type !== "auth_url") return;
        authorizationUrl = event.url;
        void openUrl(event.url);
      },
      async prompt() {
        for (;;) {
          const choice = await ctx.ui.select(
            "Sign in to Linear in your browser",
            ["Paste redirect URL", "Show sign-in link"],
            { signal: combined },
          );
          if (choice === "Show sign-in link") {
            ctx.ui.notify(`Open in your browser: ${authorizationUrl}`, "info");
            continue;
          }
          if (choice === "Paste redirect URL") {
            const value = await ctx.ui.input(
              "Paste the redirect URL",
              undefined,
              { signal: combined },
            );
            if (value) return value;
          }
          controller.abort();
          throw new Error("Linear sign-in cancelled");
        }
      },
    });
    return true;
  } catch (error) {
    if (combined.aborted) return false;
    throw error;
  } finally {
    controller.abort();
  }
}
