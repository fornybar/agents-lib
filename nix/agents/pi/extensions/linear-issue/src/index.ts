import { join } from "node:path";
import { homedir } from "node:os";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { sessionCost } from "./cost.ts";
import { costSync } from "./cost-sync.ts";
import {
  displayText,
  fetchIssueContext,
  linearClient,
  parseIssueReference,
  resolveIssue,
  searchIssues,
} from "./linear.ts";
import { LinearMcp, LinearUnavailableError } from "./mcp.ts";
import { linearProvider, linearUrl } from "./oauth.ts";
import { pickIssue } from "./picker.ts";
import { openUrl, signInLinear } from "./signin.ts";
import {
  loadForkRecord,
  loadRecord,
  parseInherited,
  recordPath,
  saveRecord,
  type AssociationRecord,
  type SessionRecord,
} from "./record.ts";

type Binding =
  | {
      readonly kind: "pending";
      readonly record?: SessionRecord;
      readonly reference?: string;
    }
  | {
      readonly kind: "ready";
      readonly record: SessionRecord;
      readonly reference?: string;
    }
  | {
      readonly kind: "failed";
      readonly record?: SessionRecord;
      readonly error: unknown;
      readonly reference?: never;
    };

const contextType = "Linear issue";

export default function (
  pi: ExtensionAPI,
  createMcp = (getToken: () => Promise<string | undefined>) =>
    new LinearMcp(getToken),
  serverUrl = linearUrl,
) {
  pi.registerFlag("issue", {
    type: "string",
    description: "Linear issue identifier or URL",
  });
  pi.registerFlag("no-issue", {
    type: "boolean",
    description: "Continue without linking a Linear issue",
  });
  pi.registerFlag("track-cost", {
    type: "boolean",
    description: "Publish session costs to the linked Linear issue",
  });
  const child = process.env.PI_SUBAGENT_CHILD === "1";
  const inherited = process.env.PI_LINEAR_BINDING;
  const directory = join(
    process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent"),
    "linear-issue",
  );
  pi.registerProvider("linear", linearProvider(serverUrl));
  const mcp = createMcp(() =>
    currentContext.modelRegistry.getApiKeyForProvider("linear"),
  );
  let binding: Binding = { kind: "pending" };
  let path: string;
  let currentContext: ExtensionContext;
  let validating = false;
  let choosing = false;
  let loginController: AbortController | undefined;
  let startupTrack = false;
  let sessionGeneration = 0;
  let contextLoad:
    { controller: AbortController; task: Promise<void> } | undefined;
  let treeChanged = false;
  const reportError = (error: unknown) => {
    const message = `Linear issue: ${error instanceof Error ? error.message : "operation failed"}`;
    if (currentContext?.hasUI) currentContext.ui.notify(message, "error");
    else process.stderr.write(`${message}\n`);
  };
  const inheritAssociation = (association: SessionRecord) => {
    process.env.PI_LINEAR_BINDING = JSON.stringify({
      sessionId: association.sessionId,
      issue: association.issue,
      skipped: association.skipped,
      costTracking: association.issue ? association.costTracking : undefined,
    });
  };
  const selectionBusy = () =>
    validating || choosing || loginController || costs.busy || contextLoad;
  const requirePersistence = (ctx: ExtensionContext) => {
    if (!child && !ctx.sessionManager.getSessionFile())
      throw new Error(
        "Root sessions require persistence; --no-session is unsupported",
      );
  };
  const requireHealthy = () => {
    if (binding.kind === "failed") throw binding.error;
  };
  const linked = () =>
    binding.kind === "ready" && binding.record.issue
      ? binding.record
      : undefined;
  const status = () => {
    let text = "Choose an issue with /linear";
    if (binding.kind === "failed") text = "Linear issue validation failed";
    else if (binding.kind === "ready" && binding.record?.skipped)
      text = "No Linear issue";
    else if (binding.kind === "ready" && binding.record?.issue)
      text = `${displayText(binding.record.issue.identifier)}: ${displayText(binding.record.issue.title)}`;
    currentContext.ui.setStatus("linear-issue", text);
  };
  const fetchSnapshot = async (
    ctx: ExtensionContext,
    association: AssociationRecord,
    beforeRun: boolean,
    signal: AbortSignal,
  ) => {
    const hasSnapshot = () =>
      ctx.sessionManager
        .getBranch()
        .some(
          (entry) =>
            entry.type === "custom_message" &&
            entry.customType === contextType &&
            (entry.details as { issueId?: unknown } | undefined)?.issueId ===
              association.issue.id,
        );
    if (hasSnapshot()) return;
    if (!beforeRun && !ctx.isIdle())
      throw new Error("Wait until the agent is idle to load issue context");
    const session = sessionGeneration;
    const sessionId = ctx.sessionManager.getSessionId();
    const leaf = ctx.sessionManager.getLeafId();
    const content = await fetchIssueContext(
      linearClient(mcp, 10000, signal),
      association.issue,
    );
    signal.throwIfAborted();
    if (
      session !== sessionGeneration ||
      currentContext.sessionManager.getSessionId() !== sessionId ||
      ctx.sessionManager.getLeafId() !== leaf ||
      binding.record?.issue?.id !== association.issue.id
    )
      throw new Error("Session changed while loading Linear issue context");
    if (hasSnapshot()) return;
    pi.sendMessage(
      {
        customType: contextType,
        content,
        display: true,
        details: {
          issueId: association.issue.id,
          identifier: association.issue.identifier,
        },
      },
      { triggerTurn: false },
    );
  };
  const snapshot = (
    ctx: ExtensionContext,
    association: AssociationRecord,
    beforeRun = false,
  ) => {
    if (contextLoad) return contextLoad.task;
    const controller = new AbortController();
    const task = fetchSnapshot(ctx, association, beforeRun, controller.signal);
    const load = { controller, task };
    contextLoad = load;
    return task.finally(() => {
      if (contextLoad === load) contextLoad = undefined;
    });
  };
  const loadSnapshot = async (
    ctx: ExtensionContext,
    association: AssociationRecord,
    beforeRun = false,
  ) => {
    const session = sessionGeneration;
    try {
      await snapshot(ctx, association, beforeRun);
    } catch (error) {
      if (session !== sessionGeneration) return;
      const reason =
        error instanceof Error ? `: ${displayText(error.message)}` : "";
      reportError(
        new Error(
          `Could not load Linear issue context${reason}; use /linear context to retry`,
        ),
      );
    }
  };
  const bind = async (ctx: ExtensionContext, value: string) => {
    requireHealthy();
    if (child && binding.record?.skipped)
      throw new Error("Child sessions inherit their parent's Linear choice");
    requirePersistence(ctx);
    const sessionId = ctx.sessionManager.getSessionId();
    const bindingPath = path;
    const session = sessionGeneration;
    if (validating || costs.busy)
      throw new Error("Linear issue validation is already running");
    const assertCurrent = () => {
      if (
        currentContext.sessionManager.getSessionId() !== sessionId ||
        path !== bindingPath ||
        session !== sessionGeneration
      )
        throw new Error("Session changed during Linear validation");
    };
    validating = true;
    try {
      const issue = await resolveIssue(linearClient(mcp), value);
      assertCurrent();
      if (binding.record?.issue && binding.record.issue.id !== issue.id)
        throw new Error("Session already belongs to a different Linear issue");
      const wasSkipped = binding.record?.skipped === true;
      const wasLinked = !!binding.record?.issue;
      let costTracking = binding.record?.issue
        ? binding.record.costTracking
        : false;
      if (!wasLinked && !child && ctx.mode === "tui") {
        const choice = await ctx.ui.select(
          "Track session costs on this issue?",
          ["Yes", "No"],
        );
        assertCurrent();
        if (choice !== "Yes" && choice !== "No") {
          startupTrack = false;
          binding = { ...binding, reference: undefined };
          if (binding.record?.skipped) {
            binding = { kind: "ready", record: binding.record };
            inheritAssociation(binding.record);
            status();
          }
          return;
        }
        costTracking = choice === "Yes";
      } else if (!child && startupTrack) costTracking = true;
      assertCurrent();
      await costs.settled;
      assertCurrent();
      const next: AssociationRecord = {
        ...binding.record,
        skipped: undefined,
        version: 1,
        sessionId:
          binding.record?.sessionId || ctx.sessionManager.getSessionId(),
        issue,
        costTracking,
      };
      if (!child) await saveRecord(bindingPath, next);
      assertCurrent();
      binding = { kind: "ready", record: next };
      startupTrack = false;
      inheritAssociation(next);
      status();
      await loadSnapshot(ctx, next);
      if (session === sessionGeneration && (wasSkipped || wasLinked))
        costs.schedule();
    } finally {
      validating = false;
    }
  };
  const skip = async (ctx: ExtensionContext) => {
    requireHealthy();
    if (child)
      throw new Error("Child sessions inherit their parent's Linear choice");
    requirePersistence(ctx);
    if (binding.record?.issue)
      throw new Error("Session already belongs to a Linear issue");
    if (validating || costs.busy)
      throw new Error("Linear issue validation is already running");
    const session = sessionGeneration;
    const bindingPath = path;
    validating = true;
    try {
      const next: SessionRecord = {
        version: 1,
        sessionId: ctx.sessionManager.getSessionId(),
        skipped: true,
        ...(binding.record?.inheritedEntryIds && {
          inheritedEntryIds: binding.record.inheritedEntryIds,
        }),
      };
      await saveRecord(bindingPath, next);
      if (session !== sessionGeneration)
        throw new Error("Session changed during Linear selection");
      binding = { kind: "ready", record: next };
      startupTrack = false;
      inheritAssociation(next);
      status();
    } finally {
      validating = false;
    }
  };
  const login = async (ctx: ExtensionContext) => {
    if (loginController) return false;
    const controller = new AbortController();
    loginController = controller;
    const session = sessionGeneration;
    try {
      const signedIn = await signInLinear(ctx, serverUrl, controller.signal);
      if (controller.signal.aborted || session !== sessionGeneration)
        return false;
      if (signedIn)
        ctx.ui.notify(
          "Signed in. Run /mcp reconnect linear if Linear tools are unavailable.",
          "info",
        );
      return signedIn;
    } finally {
      if (loginController === controller) loginController = undefined;
    }
  };
  const linkWithLogin = async (ctx: ExtensionContext, value: string) => {
    try {
      await bind(ctx, value);
    } catch (error) {
      if (!(error instanceof LinearUnavailableError) || ctx.mode !== "tui")
        throw error;
      if (binding.kind === "failed") throw error;
      binding = { ...binding, reference: value };
      if (await login(ctx)) await bind(ctx, value);
    }
  };
  const pickAndLink = async (ctx: ExtensionContext) => {
    let initialQuery = "";
    for (;;) {
      const result = await pickIssue(ctx, {
        initialQuery,
        isAuthError: (error) => error instanceof LinearUnavailableError,
        suggest: async (query) => searchIssues(linearClient(mcp), query),
      });
      if (!result) return;
      if (result.type === "issue") {
        await linkWithLogin(ctx, result.value);
        return;
      }
      if (!(await login(ctx))) return;
      initialQuery = result.query;
    }
  };
  const exclusive = async (run: () => Promise<void>) => {
    if (choosing) return;
    choosing = true;
    try {
      await run();
    } finally {
      choosing = false;
    }
  };
  const choose = async (ctx: ExtensionContext) => {
    if (choosing) return;
    requireHealthy();
    if (child)
      throw new Error("Child sessions inherit their parent's Linear choice");
    if (binding.kind === "ready" && binding.record?.issue) {
      ctx.ui.notify(
        `Linked to ${displayText(binding.record.issue.identifier)}`,
        "info",
      );
      return;
    }
    await exclusive(async () => {
      if (binding.record?.issue) {
        await linkWithLogin(ctx, binding.reference || binding.record.issue.id);
        return;
      }
      const choice = await ctx.ui.select("Linear reference", [
        "Link a Linear issue",
        "Skip",
      ]);
      if (choice === "Skip") await skip(ctx);
      else if (choice === "Link a Linear issue") await pickAndLink(ctx);
    });
  };
  const costs = costSync(
    pi.events,
    mcp,
    () =>
      !child && binding.record?.issue
        ? { record: binding.record, path, ready: binding.kind === "ready" }
        : undefined,
    () => validating,
    (next) => {
      binding = { ...binding, record: next };
      inheritAssociation(next);
    },
    reportError,
    () =>
      sessionCost(
        currentContext.sessionManager.getBranch(),
        binding.record?.inheritedEntryIds ?? [],
      ),
  );
  pi.on("session_start", async (event, ctx) => {
    loginController?.abort();
    sessionGeneration++;
    contextLoad?.controller.abort();
    contextLoad = undefined;
    treeChanged = false;
    await costs.reset();
    startupTrack =
      event.reason === "startup" && pi.getFlag("track-cost") === true;
    currentContext = ctx;
    binding = { kind: "pending" };
    delete process.env.PI_LINEAR_BINDING;
    try {
      if (child) {
        if (!inherited)
          throw new Error("Child process has no inherited Linear association");
        const parent: SessionRecord = {
          ...parseInherited(inherited),
          version: 1,
        };
        binding = parent.skipped
          ? { kind: "ready", record: parent }
          : { kind: "pending", record: parent, reference: parent.issue.id };
        if (parent.skipped) process.env.PI_LINEAR_BINDING = inherited;
        status();
        return;
      }
      requirePersistence(ctx);
      path = recordPath(directory, ctx.sessionManager.getSessionId());
      const saved = await loadRecord(path, ctx.sessionManager.getSessionId());
      binding = { kind: "pending", record: saved, reference: saved?.issue?.id };
      const supplied =
        event.reason === "startup" ? pi.getFlag("issue") : undefined;
      const noIssue =
        event.reason === "startup" && pi.getFlag("no-issue") === true;
      if (noIssue && typeof supplied === "string" && supplied)
        throw new Error("--issue and --no-issue cannot be combined");
      const parentSession = ctx.sessionManager.getHeader()?.parentSession;
      if (parentSession && !binding.record) {
        startupTrack = false;
        const fork = await loadForkRecord(
          parentSession,
          directory,
          ctx.sessionManager.getSessionId(),
        );
        binding = { kind: "pending", record: fork, reference: fork.issue?.id };
        await saveRecord(path, fork);
      }
      if (noIssue) await skip(ctx);
      else if (typeof supplied === "string" && supplied)
        binding = { ...binding, reference: supplied };
      else if (binding.record?.skipped) {
        binding = { kind: "ready", record: binding.record };
        inheritAssociation(binding.record);
      } else if (binding.record?.issue && !startupTrack) {
        const association = binding.record;
        binding = { kind: "ready", record: association };
        inheritAssociation(association);
        await loadSnapshot(ctx, association);
        costs.schedule();
      }
      status();
      if (binding.kind !== "ready" && !binding.reference && ctx.mode !== "tui")
        throw new Error(
          "Provide --issue or --no-issue for a new non-interactive session; authenticate first with /login linear",
        );
    } catch (error) {
      binding = { kind: "failed", record: binding.record, error };
      reportError(error);
      status();
      if (ctx.mode === "print" || ctx.mode === "json") process.exitCode = 1;
    }
    if (
      ctx.mode !== "tui" ||
      child ||
      binding.kind === "failed" ||
      binding.kind === "ready"
    )
      return;
    try {
      if (binding.reference) await linkWithLogin(ctx, binding.reference);
      else await choose(ctx);
    } catch (error) {
      reportError(error);
    }
  });
  pi.registerCommand("linear", {
    description: "Choose a Linear issue or continue without one",
    handler: async (args, ctx) => {
      try {
        const command = args.trim();
        if (!command && ctx.mode === "tui") {
          await choose(ctx);
          return;
        }
        if (command === "login") {
          if (ctx.mode !== "tui")
            throw new Error("Use /login linear to sign in");
          await login(ctx);
          return;
        }
        if (command === "skip") {
          await skip(ctx);
          return;
        }
        if (command === "context") {
          const association = linked();
          if (!association)
            throw new Error("No Linear issue linked; use /linear to link one");
          await snapshot(ctx, association);
          return;
        }
        const match = command.match(/^link(?:\s+(.+))?$/);
        if (!match)
          throw new Error(
            "Usage: /linear link TEAM-123 | /linear login | /linear skip | /linear context",
          );
        const value = match[1] || binding.reference;
        if (value) await linkWithLogin(ctx, value);
        else if (ctx.mode === "tui") await exclusive(() => pickAndLink(ctx));
        else throw new Error("A Linear issue is required");
      } catch (error) {
        reportError(error);
      }
    },
  });
  pi.registerCommand("open-issue", {
    description: "Open the linked Linear issue in the default browser",
    handler: async (args, ctx) => {
      try {
        if (args.trim()) throw new Error("Usage: /open-issue");
        if (!binding.record?.issue)
          throw new Error("No Linear issue linked; use /linear to link one");
        let url: string;
        try {
          url = new URL(binding.record.issue.url).href;
        } catch {
          throw new Error("Invalid Linear issue URL");
        }
        if (
          parseIssueReference(url)?.toUpperCase() !==
          binding.record.issue.identifier.toUpperCase()
        )
          throw new Error("Invalid Linear issue URL");
        void openUrl(url).then((opened) => {
          if (!opened)
            reportError(
              new Error(`Could not open the browser; open ${url} manually`),
            );
        });
      } catch (error) {
        reportError(error);
      }
    },
  });
  const beforeTransition = async (fork = false) => {
    const blocked = () => selectionBusy() || (fork && binding.kind !== "ready");
    if (blocked()) return { cancel: true };
    await costs.flush();
    if (blocked()) return { cancel: true };
  };
  pi.on("session_before_switch", () => beforeTransition());
  pi.on("session_before_fork", () => beforeTransition(true));
  pi.on("input", async (_event, ctx) => {
    if (treeChanged && binding.kind === "ready" && binding.record?.issue) {
      treeChanged = false;
      await loadSnapshot(ctx, binding.record);
    }
    if (contextLoad) {
      reportError(new Error("Linear issue context is still loading"));
      return { action: "handled" };
    }
    if (binding.kind !== "ready" && binding.reference) {
      try {
        await bind(ctx, binding.reference);
      } catch (error) {
        if (ctx.mode === "tui") reportError(error);
        else {
          binding = { kind: "failed", record: binding.record, error };
          status();
          if (ctx.mode === "print" || ctx.mode === "json") process.exitCode = 1;
        }
      }
    }
    if (binding.kind === "failed") reportError(binding.error);
    else if (binding.kind !== "ready")
      reportError(
        new Error("Run /linear to choose an issue or continue without one"),
      );
    return binding.kind === "ready"
      ? { action: "continue" }
      : { action: "handled" };
  });
  pi.on("before_agent_start", async (_event, ctx) => {
    const session = sessionGeneration;
    const pending = contextLoad?.task;
    if (pending) {
      try {
        await pending;
      } catch {}
    }
    if (session !== sessionGeneration || binding.kind !== "ready") {
      ctx.abort();
      reportError(new Error("Link a Linear issue before starting model work"));
      return;
    }
    if (treeChanged && binding.record?.issue) {
      treeChanged = false;
      if (!pending) await loadSnapshot(ctx, binding.record, true);
      if (session !== sessionGeneration || binding.kind !== "ready")
        ctx.abort();
    }
  });
  pi.on("tool_call", () =>
    binding.kind === "ready"
      ? undefined
      : { block: true, reason: "No validated Linear association" },
  );
  pi.on("session_before_compact", () =>
    binding.kind === "ready" && !contextLoad ? undefined : { cancel: true },
  );
  pi.on("session_before_tree", () =>
    binding.kind === "ready" && !contextLoad ? undefined : { cancel: true },
  );
  pi.on("session_tree", () => {
    treeChanged = true;
  });
  pi.on("cache_warming_decision", () =>
    binding.kind === "ready" && !contextLoad ? undefined : { action: "stop" },
  );
  pi.on("agent_settled", () => {
    costs.schedule();
  });
  pi.on("session_compact", () => {
    costs.schedule();
  });
  pi.on("session_shutdown", async () => {
    loginController?.abort();
    contextLoad?.controller.abort();
    try {
      await costs.shutdown();
    } finally {
      if (binding.kind === "ready")
        binding = {
          kind: "pending",
          record: binding.record,
          reference: binding.reference,
        };
    }
  });
  pi.events.on("subagent:async-complete", () => {
    costs.schedule();
  });
  pi.registerCommand("linear-cost", {
    description: "Enable, disable, or synchronize Linear cost tracking",
    handler: async (args) => {
      const command = args.trim();
      try {
        if (command && command !== "on" && command !== "off")
          throw new Error("Usage: /linear-cost [on|off]");
        requireHealthy();
        if (costs.closing) throw new Error("Session is shutting down");
        if (!linked())
          throw new Error("No Linear issue linked; cost is not synchronized");
        if (child)
          throw new Error(
            "Child sessions inherit their parent's Linear choice",
          );
        if (!command) {
          await costs.synchronize();
          return;
        }
        if (validating || choosing || loginController)
          throw new Error("Linear issue selection is already running");
        await costs.update(command === "on");
      } catch (error) {
        reportError(error);
      }
    },
  });
}
