import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

type Issue = {
  id: string;
  uuid: string;
  title: string;
  url: string;
  description?: string;
  relations: {
    blocks: { id: string; title: string }[];
    blockedBy: { id: string; title: string }[];
    relatedTo: { id: string; title: string }[];
    duplicateOf: { id: string; title: string } | null;
  };
};
type Comment = {
  issueId: string;
  body: string;
  author: { id: string };
  createdAt: string;
};
type Patch =
  | { op: "append"; text: string }
  | { op: "replace"; old_string: string; new_string: string };
type Args = {
  id?: string;
  fields?: string[];
  issueId?: string;
  limit?: number;
  cursor?: string;
  patch?: Patch[];
};
type Call = { name: string; args: Args };
type RpcResponse = {
  type: "response";
  id: string;
  success?: boolean;
  data?: unknown;
};
type RpcCommand =
  | { id: string; type: "prompt"; message: string }
  | { id: string; type: "get_messages" }
  | { id: string; type: "get_state" }
  | { id: string; type: "switch_session"; sessionPath: string }
  | { id: string; type: "get_fork_messages" }
  | { id: string; type: "fork"; entryId: string };

const binary = process.env.PI_TEST_BINARY || "pi";
const src = (file: string) =>
  resolve(new URL(`../src/${file}`, import.meta.url).pathname);
const issueUuid = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
const turnCost = 0.250012;

const costExtension = `
export default function (pi) {
  let ctx;
  pi.on("session_start", (_event, current) => { ctx = current; });
  pi.registerCommand("record-cache-warm", {
    handler: (_, ctx) => ctx.sessionManager.appendUsage("cache_warm", "stub", "stub", {
      input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.125 },
    }),
  });
  pi.events.on("subagents:rpc:v1:request", request => {
    const turns = ctx.sessionManager.getBranch().filter(entry => entry.type === "message" && entry.message.role === "assistant").length;
    pi.events.emit("subagents:rpc:v1:reply:" + request.requestId, { version: 1, requestId: request.requestId, success: true, data: { version: 1, childTotal: { cost: turns * 0.25 } } });
  });
}
`;

const body = async (request: IncomingMessage) => {
  let text = "";
  for await (const chunk of request) text += chunk;
  return text;
};

const listen = async (server: Server) => {
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}`;
};

async function fixture({
  description,
  comments = [],
  concurrentSaves = 0,
  normalize = false,
}: {
  description?: string;
  comments?: Comment[];
  concurrentSaves?: number;
  normalize?: boolean;
} = {}) {
  const root = await mkdtemp(join(tmpdir(), "pi-linear-"));
  const agent = join(root, "agent");
  const work = join(root, "work");
  await mkdir(agent, { recursive: true });
  await mkdir(work, { recursive: true });
  const issue: Issue = {
    id: "DEV-1",
    uuid: issueUuid,
    title: "Fixture issue",
    url: "https://linear.app/team/issue/DEV-1/fixture",
    description,
    relations: {
      blocks: [],
      blockedBy: [],
      relatedTo: [{ id: "DEV-2", title: "Related fixture" }],
      duplicateOf: null,
    },
  };
  const calls: Call[] = [];
  const events: string[] = [];
  const modelRequests: { messages: { content: unknown }[] }[] = [];
  const waiting: (() => void)[] = [];

  const tool = async ({ name, args }: Call): Promise<unknown> => {
    const found = args.id === issue.id || args.id === issue.uuid;
    if (name === "get_issue") {
      if (!found) throw new Error(`Issue ${args.id} not found`);
      const all: Record<string, unknown> = {
        ...issue,
        description: issue.description ?? null,
      };
      return Object.fromEntries(
        (args.fields ?? []).map((field) => [field, all[field]]),
      );
    }
    if (name === "list_comments") {
      const start = Number(args.cursor ?? 0);
      const end = start + (args.limit ?? 50);
      return {
        comments: comments.slice(start, end),
        hasNextPage: end < comments.length,
        cursor: end < comments.length ? String(end) : null,
      };
    }
    if (name === "save_issue" && found && args.patch) {
      if (concurrentSaves > 0) {
        concurrentSaves--;
        await new Promise<void>((done) => {
          waiting.push(done);
          if (concurrentSaves === 0) waiting.forEach((release) => release());
        });
      }
      let content = issue.description ?? "";
      for (const patch of args.patch) {
        if (patch.op === "append") content += patch.text;
        else if (content.split(patch.old_string).length === 2)
          content = content.replace(patch.old_string, () => patch.new_string);
        else throw new Error("old_string must match exactly once");
      }
      issue.description = normalize
        ? content.replaceAll("| --- | ---: |", "| -- | -- |")
        : content;
      return { id: issue.id };
    }
    throw new Error(`Unsupported call ${name}`);
  };

  const model = createServer(async (request, response) => {
    modelRequests.push(JSON.parse(await body(request)));
    events.push("model");
    const chunk = (data: object) =>
      `data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 1, model: "stub", ...data })}\n\n`;
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.write(
      chunk({
        choices: [
          { index: 0, delta: { role: "assistant", content: "stub reply" } },
        ],
      }),
    );
    response.write(
      chunk({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }),
    );
    response.write(
      chunk({
        choices: [],
        usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
      }),
    );
    response.end("data: [DONE]\n\n");
  });
  const mcp = createServer(async (request, response) => {
    const message =
      request.method === "POST" && JSON.parse(await body(request));
    if (!message || message.id === undefined) {
      response.writeHead(message ? 202 : 405);
      response.end();
      return;
    }
    const reply = (result: unknown) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
    };
    if (message.method === "initialize")
      return reply({
        protocolVersion: message.params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: "fake-linear", version: "1" },
      });
    if (message.method !== "tools/call") return reply({});
    const call: Call = {
      name: message.params.name,
      args: message.params.arguments ?? {},
    };
    calls.push(call);
    events.push(`mcp:${call.name}`);
    try {
      const value = await tool(call);
      reply({ content: [{ type: "text", text: JSON.stringify(value) }] });
    } catch (error) {
      reply({
        content: [{ type: "text", text: (error as Error).message }],
        isError: true,
      });
    }
  });
  const modelUrl = await listen(model);
  const mcpUrl = `${await listen(mcp)}/mcp`;

  const linearExtension = join(root, "linear.ts");
  const costPath = join(root, "cost.ts");
  const finalizerPath = join(root, "finalizer.ts");
  const finalizerMarker = join(root, "finalized");
  await writeFile(costPath, costExtension);
  await writeFile(
    finalizerPath,
    `import { writeFile } from "node:fs/promises";
export default pi => pi.on("session_shutdown", async () => {
  await new Promise(resolve => setTimeout(resolve, 10));
  await writeFile(${JSON.stringify(finalizerMarker)}, "done");
});`,
  );
  await writeFile(
    linearExtension,
    `import extension from ${JSON.stringify(src("index.ts"))};
import { LinearMcp } from ${JSON.stringify(src("mcp.ts"))};
export default pi => extension(pi, () => new LinearMcp(async () => "token", ${JSON.stringify(mcpUrl)}), ${JSON.stringify(mcpUrl)});
`,
  );
  await writeFile(
    join(agent, "models.json"),
    JSON.stringify({
      providers: {
        stub: {
          baseUrl: `${modelUrl}/v1`,
          api: "openai-completions",
          apiKey: "stub-key",
          models: [
            {
              id: "stub",
              cost: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
            },
          ],
        },
      },
    }),
  );

  const sessionIds = () =>
    existsSync(join(agent, "linear-issue"))
      ? readdirSync(join(agent, "linear-issue"))
          .filter((name) => name.endsWith(".json"))
          .map((name) => decodeURIComponent(name.slice(0, -5)))
      : [];

  const launch = (args: string[], { childSession = false } = {}) => {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      HOME: root,
      PI_CODING_AGENT_DIR: agent,
      PI_OFFLINE: "1",
      PI_SKIP_VERSION_CHECK: "1",
    };
    delete env.PI_SUBAGENT_CHILD;
    delete env.PI_LINEAR_BINDING;
    if (childSession) env.PI_SUBAGENT_CHILD = "1";
    const child = spawn(
      binary,
      [
        "--offline",
        "--no-extensions",
        ...["-e", costPath, "-e", linearExtension, "-e", finalizerPath],
        "--no-skills",
        "--no-context-files",
        ...["--provider", "stub", "--model", "stub"],
        ...args,
      ],
      { cwd: work, env, stdio: "pipe" },
    );
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), 40000);
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    const closed = new Promise<{ code: number | null; stderr: string }>(
      (done, reject) => {
        child.on("error", reject);
        child.on("close", (code) => {
          clearTimeout(timer);
          done({ code, stderr });
        });
      },
    );
    const lines = () =>
      stdout
        .split("\n")
        .filter((line) => line.startsWith("{"))
        .map(
          (line) =>
            JSON.parse(line) as {
              type?: string;
              id?: string;
              method?: string;
              notifyType?: string;
              message?: string;
            },
        );
    const response = (id: string) =>
      lines().find((x) => x.type === "response" && x.id === id) as
        RpcResponse | undefined;
    const waitFor = (condition: () => unknown, what: string) =>
      new Promise<void>((done, fail) => {
        const started = Date.now();
        const tick = () => {
          if (condition()) return done();
          if (child.exitCode !== null || Date.now() - started > 20000)
            return fail(new Error(`no ${what}\n${stderr}`));
          setTimeout(tick, 50);
        };
        tick();
      });
    const turns = () =>
      lines().filter((x) => x.type === "agent_settled").length;
    return {
      closed,
      end: () => child.stdin.end(),
      notifications: () =>
        lines().filter(
          (line) =>
            line.type === "extension_ui_request" && line.method === "notify",
        ),
      async request(command: RpcCommand) {
        child.stdin.write(JSON.stringify(command) + "\n");
        await waitFor(() => response(command.id), command.id);
        return response(command.id)!;
      },
      async prompt(message: string) {
        const before = turns();
        child.stdin.write(
          JSON.stringify({ id: message, type: "prompt", message }) + "\n",
        );
        await waitFor(() => turns() > before, `turn for ${message}`);
      },
    };
  };
  const run = async (args: string[]) => {
    const process = launch(args);
    process.end();
    const result = await process.closed;
    assert.equal(result.code, 0, result.stderr);
    assert.doesNotMatch(result.stderr, /Linear issue:/);
  };
  const cleanup = async () => {
    model.closeAllConnections();
    model.close();
    mcp.closeAllConnections();
    mcp.close();
    await rm(root, { recursive: true, force: true });
  };
  return {
    issue,
    calls: (name: string) => calls.filter((call) => call.name === name),
    events,
    modelRequests,
    sessionIds,
    finalized: () =>
      existsSync(finalizerMarker)
        ? readFileSync(finalizerMarker, "utf8")
        : undefined,
    launch,
    run,
    cleanup,
  };
}

const footer = (rows: Record<string, number>, delimiter = "| --- | ---: |") =>
  `### Session costs\n\n| Session | Cost (USD) |\n${delimiter}\n` +
  Object.keys(rows)
    .sort()
    .map((id) => `| \`${id}\` | $${rows[id].toFixed(6)} |\n`)
    .join("") +
  `| **Total** | **$${Object.values(rows)
    .reduce((sum, cost) => sum + cost, 0)
    .toFixed(6)}** |`;

test("linked issue context reaches the model once across fork and resume", async () => {
  const description = "Complete description";
  const comments = Array.from({ length: 101 }, (_, i) => ({
    issueId: issueUuid,
    body: `Comment number ${i}`,
    author: { id: `author-${i}` },
    createdAt: "2026-06-01T10:00:00Z",
  }));
  const f = await fixture({ description, comments });
  try {
    const session = f.launch(["--mode", "rpc", "--issue", "DEV-1"]);
    await session.request({
      id: "link",
      type: "prompt",
      message: "/linear link",
    });
    assert.deepEqual(
      f.events.filter((event) => event === "model"),
      [],
    );
    const { messages } = (
      await session.request({ id: "messages", type: "get_messages" })
    ).data as { messages: { customType?: string; content?: string }[] };
    const context = messages.filter((m) => m.customType === "Linear issue");
    assert.equal(context.length, 1);
    assert.ok(context[0].content?.includes(description));
    assert.match(context[0].content!, /Related: DEV-2 — Related fixture/);
    assert.match(
      context[0].content!,
      /author-0 · 2026-06-01T10:00:00Z\nComment number 0\n[^]*Comment number 100/,
    );
    await session.prompt("First prompt");
    comments.push({
      issueId: issueUuid,
      body: "Comment added after linking",
      author: { id: "later-author" },
      createdAt: "2026-06-02T10:00:00Z",
    });
    const [parent] = f.sessionIds();
    const forks = await session.request({
      id: "forks",
      type: "get_fork_messages",
    });
    const [{ entryId }] = (forks.data as { messages: { entryId: string }[] })
      .messages;
    await session.request({ id: "fork", type: "fork", entryId });
    await session.prompt("Fork prompt");
    session.end();
    assert.equal((await session.closed).code, 0);
    await f.run(["-p", "--session", parent, "Resume prompt"]);
    assert.equal(f.modelRequests.length, 3);
    for (const request of f.modelRequests) {
      const messages = JSON.stringify(request.messages);
      assert.equal(messages.split(description).length - 1, 1);
      assert.match(messages, /Comment number 0/);
      assert.match(messages, /Comment number 100/);
      assert.match(messages, /Related: DEV-2 — Related fixture/);
      assert.doesNotMatch(messages, /Comment added after linking/);
    }
  } finally {
    await f.cleanup();
  }
});

test("print mode validates --issue before the first model request and writes the footer on exit", async () => {
  const f = await fixture();
  try {
    await f.run([
      "-p",
      "--track-cost",
      "--issue",
      "https://linear.app/team/issue/DEV-1/fixture",
      "hello",
    ]);
    assert.ok(f.events.includes("mcp:get_issue"));
    assert.ok(f.events.indexOf("model") > f.events.indexOf("mcp:get_issue"));
    assert.ok(f.events.indexOf("mcp:save_issue") > f.events.indexOf("model"));
    const [id] = f.sessionIds();
    assert.equal(f.issue.description, "\n\n" + footer({ [id]: turnCost }));
  } finally {
    await f.cleanup();
  }
});

for (const mode of ["print", "json"] as const) {
  for (const [label, args, options, error, issueLookup] of [
    ["missing choice", [], {}, /Provide --issue/, false],
    [
      "invalid reference",
      ["--issue", "invalid reference"],
      {},
      /one Linear issue/,
      false,
    ],
    [
      "no session",
      ["--issue", "DEV-1", "--no-session"],
      {},
      /require persistence/,
      false,
    ],
    [
      "child without inheritance",
      ["--issue", "DEV-1"],
      { childSession: true },
      /no inherited Linear association/,
      false,
    ],
    [
      "unknown issue",
      ["--track-cost", "--issue", "DEV-404"],
      {},
      /Linear MCP request failed/,
      true,
    ],
  ] as const) {
    test(`${mode} mode rejects ${label} and finalizes extensions`, async () => {
      const f = await fixture();
      try {
        const process = f.launch(
          [
            ...(mode === "print" ? ["-p"] : ["--mode", "json"]),
            ...args,
            "first",
            "second",
          ],
          options,
        );
        process.end();
        const result = await process.closed;
        assert.equal(result.code, 1, result.stderr);
        assert.match(result.stderr, error);
        assert.equal(f.finalized(), "done");
        assert.deepEqual(f.sessionIds(), []);
        assert.equal(f.events.includes("mcp:get_issue"), issueLookup);
        assert.equal(f.events.includes("mcp:save_issue"), false);
        assert.equal(f.events.includes("model"), false);
      } finally {
        await f.cleanup();
      }
    });
  }
}

for (const [label, args, error] of [
  ["missing choice", [], /Provide --issue/],
  ["unknown issue", ["--issue", "DEV-404"], /Linear MCP request failed/],
] as const) {
  test(`RPC ${label} leaves a failed session for the client to close`, async () => {
    const f = await fixture();
    const session = f.launch(["--mode", "rpc", ...args]);
    try {
      for (const id of ["first", "second"]) {
        const before = session.notifications().length;
        const response = await session.request({
          id,
          type: "prompt",
          message: id,
        });
        assert.equal(response.success, true);
        assert.deepEqual(response.data, { disposition: "handled" });
        assert.ok(
          session
            .notifications()
            .slice(before)
            .some(
              (item) =>
                item.notifyType === "error" && error.test(item.message ?? ""),
            ),
        );
      }
      assert.equal(f.events.includes("model"), false);
      assert.equal(f.events.includes("mcp:save_issue"), false);
      assert.deepEqual(f.sessionIds(), []);
      session.end();
      assert.equal((await session.closed).code, 0);
      assert.equal(f.finalized(), "done");
    } finally {
      session.end();
      await session.closed;
      await f.cleanup();
    }
  });
}

test("/linear-cost on and off persist across resumes", async () => {
  const original = "Toggle cost tracking.";
  const f = await fixture({ description: original });
  try {
    const session = f.launch(["--mode", "rpc", "--issue", "DEV-1"]);
    await session.prompt("first");
    const [id] = f.sessionIds();
    assert.deepEqual(f.calls("save_issue"), []);
    await session.request({
      id: "on",
      type: "prompt",
      message: "/linear-cost on",
    });
    await session.request({
      id: "sync",
      type: "prompt",
      message: "/linear-cost",
    });
    assert.equal(
      f.issue.description,
      `${original}\n\n${footer({ [id]: turnCost })}`,
    );
    await session.request({
      id: "off",
      type: "prompt",
      message: "/linear-cost off",
    });
    const savesBeforeResume = f.calls("save_issue").length;
    await session.prompt("second");
    session.end();
    assert.equal((await session.closed).code, 0);
    await f.run(["-p", "--session", id, "third"]);
    assert.equal(f.calls("save_issue").length, savesBeforeResume);
    assert.equal(
      f.issue.description,
      `${original}\n\n${footer({ [id]: turnCost })}`,
    );
  } finally {
    await f.cleanup();
  }
});

test("idle usage is reconciled on session switch and shutdown", async () => {
  const f = await fixture({ description: "Requirements" });
  const target = f.launch(["--mode", "rpc", "--no-issue"]);
  try {
    await target.prompt("target");
    const targetState = await target.request({
      id: "target-state",
      type: "get_state",
    });
    const targetPath = (targetState.data as { sessionFile: string })
      .sessionFile;
    assert.ok(targetPath);
    target.end();
    assert.equal((await target.closed).code, 0);

    const session = f.launch([
      "--mode",
      "rpc",
      "--track-cost",
      "--issue",
      "DEV-1",
    ]);
    try {
      await session.prompt("first");
      const state = await session.request({ id: "state", type: "get_state" });
      const { sessionId, sessionFile } = state.data as {
        sessionId: string;
        sessionFile: string;
      };
      await session.request({
        id: "sync",
        type: "prompt",
        message: "/linear-cost",
      });
      assert.equal(
        f.issue.description,
        `Requirements\n\n${footer({ [sessionId]: turnCost })}`,
      );
      await session.request({
        id: "warm",
        type: "prompt",
        message: "/record-cache-warm",
      });
      const switched = await session.request({
        id: "switch",
        type: "switch_session",
        sessionPath: targetPath,
      });
      assert.equal(switched.success, true);
      assert.equal(
        f.issue.description,
        `Requirements\n\n${footer({ [sessionId]: turnCost + 0.125 })}`,
      );

      const resumed = await session.request({
        id: "resume",
        type: "switch_session",
        sessionPath: sessionFile,
      });
      assert.equal(resumed.success, true);
      await session.request({
        id: "sync-again",
        type: "prompt",
        message: "/linear-cost",
      });
      await session.request({
        id: "warm-again",
        type: "prompt",
        message: "/record-cache-warm",
      });
      session.end();
      assert.equal((await session.closed).code, 0);
      assert.equal(
        f.issue.description,
        `Requirements\n\n${footer({ [sessionId]: turnCost + 0.25 })}`,
      );
    } finally {
      session.end();
      await session.closed;
    }
  } finally {
    target.end();
    await target.closed;
    await f.cleanup();
  }
});

test("two sessions publishing at the same moment end with one footer and both rows", async () => {
  const original = "Existing description.\n\nWith two paragraphs.";
  const f = await fixture({ description: original, concurrentSaves: 2 });
  try {
    await Promise.all([
      f.run(["-p", "--track-cost", "--issue", "DEV-1", "left"]),
      f.run(["-p", "--track-cost", "--issue", "DEV-1", "right"]),
    ]);
    const [a, b] = f.sessionIds();
    assert.equal(
      f.issue.description,
      `${original}\n\n${footer({ [a]: turnCost, [b]: turnCost })}`,
    );
  } finally {
    await f.cleanup();
  }
});

test("Linear-normalized footers preserve both session costs", async () => {
  const f = await fixture({ description: "Requirements", normalize: true });
  try {
    await f.run(["-p", "--track-cost", "--issue", "DEV-1", "one"]);
    const [a] = f.sessionIds();
    const first = footer({ [a]: turnCost }, "| -- | -- |");
    assert.equal(f.issue.description, `Requirements\n\n${first}`);
    await f.run(["-p", "--track-cost", "--issue", "DEV-1", "two"]);
    const [b] = f.sessionIds().filter((id) => id !== a);
    assert.equal(
      f.issue.description,
      `Requirements\n\n${footer({ [a]: turnCost, [b]: turnCost }, "| -- | -- |")}`,
    );
  } finally {
    await f.cleanup();
  }
});

test(
  "bundled subagents exposes child usage through the cost RPC",
  { skip: !process.env.PI_TEST_BUNDLED },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "pi-child-cost-"));
    try {
      const probe = join(directory, "probe.ts");
      await writeFile(
        probe,
        `import { childCostRpc } from ${JSON.stringify(src("cost.ts"))};
export default pi => pi.on("session_start", async (_, ctx) => {
  ctx.sessionManager.getBranch = () => [{ id: "child", type: "message", message: { role: "toolResult", toolName: "subagent", details: { mode: "single", results: [{ agent: "worker", runId: "fixture-run", usage: { cost: 3, turns: 1 } }] } } }];
  process.stderr.write("CHILD_COST " + await childCostRpc(pi.events) + "\\n");
});`,
      );
      const result = spawnSync(
        binary,
        [
          "--mode",
          "rpc",
          "--offline",
          "--no-issue",
          "--no-extensions",
          ...process.env
            .PI_TEST_BUNDLED!.split(":")
            .flatMap((path) => ["--extension", path]),
          "--extension",
          probe,
        ],
        {
          cwd: directory,
          env: { ...process.env, PI_CODING_AGENT_DIR: directory },
          input: '{"id":"commands","type":"get_commands"}\n',
          encoding: "utf8",
          timeout: 15000,
        },
      );
      assert.equal(result.status, 0, result.stderr + result.stdout);
      assert.match(result.stderr, /^CHILD_COST 3$/m);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);
