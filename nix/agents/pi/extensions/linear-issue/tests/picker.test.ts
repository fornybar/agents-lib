import assert from "node:assert/strict";
import { test } from "node:test";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  KeybindingsManager,
  setKeybindings,
  TUI_KEYBINDINGS,
  type Component,
  type KeybindingsConfig,
} from "@earendil-works/pi-tui";
import type { IssueSuggestion } from "../src/linear.ts";
import { pickIssue } from "../src/picker.ts";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function fixture(initialQuery?: string, bindings: KeybindingsConfig = {}) {
  const keybindings = new KeybindingsManager(TUI_KEYBINDINGS, bindings);
  setKeybindings(keybindings);
  const calls: {
    query: string;
    response: ReturnType<typeof deferred<IssueSuggestion[]>>;
  }[] = [];
  const auth = new Error("auth");
  let component!: Component & { dispose?(): void };
  const custom: ExtensionContext["ui"]["custom"] = (factory) =>
    new Promise((resolve) => {
      const tui = { requestRender: () => {}, terminal: { rows: 24 } };
      const theme = { fg: (_: string, text: string) => text, bold: String };
      component = factory(
        tui as never,
        theme as never,
        keybindings as never,
        (result) => {
          component.dispose?.();
          resolve(result);
        },
      ) as typeof component;
    });
  const ctx = { ui: { custom } } as unknown as ExtensionContext;
  const result = pickIssue(ctx, {
    initialQuery,
    suggest(query) {
      const response = deferred<IssueSuggestion[]>();
      calls.push({ query, response });
      return response.promise;
    },
    isAuthError: (error) => error === auth,
  });
  return {
    calls,
    auth,
    result,
    key: (data: string) => component.handleInput!(data),
    screen: () => component.render(100).join("\n"),
  };
}

const realSetTimeout = setTimeout;
const realClearTimeout = clearTimeout;

async function settled<T>(result: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      result,
      new Promise<never>((_, reject) => {
        timer = realSetTimeout(
          () => reject(new Error("Picker did not close")),
          1000,
        );
      }),
    ]);
  } finally {
    if (timer) realClearTimeout(timer);
  }
}

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
}

test("a complete issue ID is not replaced by a different fuzzy suggestion", async () => {
  const f = fixture();
  f.calls[0].response.resolve([{ identifier: "DEV-123", title: "Other" }]);
  await flush();
  f.key("DEV-12");
  assert.match(f.screen(), /DEV-123.*Other/);
  f.key("\r");
  assert.deepEqual(await settled(f.result), { type: "issue", value: "DEV-12" });
});

test("arrow navigation selects a fuzzy suggestion over a typed identifier", async () => {
  const f = fixture();
  f.calls[0].response.resolve([{ identifier: "DEV-123", title: "Other" }]);
  await flush();
  f.key("DEV-12");
  f.key("\x1b[B");
  f.key("\r");
  assert.deepEqual(await settled(f.result), {
    type: "issue",
    value: "DEV-123",
  });
});

test("Ctrl+C cancels the picker", async () => {
  const f = fixture();
  f.key("\x03");
  assert.equal(await settled(f.result), undefined);
});

test("remapped navigation and confirmation select a suggestion over a typed ID", async () => {
  const f = fixture(undefined, {
    "tui.select.down": "ctrl+n",
    "tui.select.confirm": "ctrl+s",
  });
  f.calls[0].response.resolve([
    { identifier: "DEV-12", title: "First" },
    { identifier: "DEV-123", title: "Second" },
  ]);
  await flush();
  f.key("DEV-12");
  assert.match(f.screen(), /ctrl\+n/);
  assert.match(f.screen(), /ctrl\+s/);
  f.key("\x0e");
  f.key("\x13");
  assert.deepEqual(await settled(f.result), {
    type: "issue",
    value: "DEV-123",
  });
});

test("remapped confirmation preserves a typed issue ID without navigation", async () => {
  const f = fixture(undefined, { "tui.select.confirm": "ctrl+s" });
  f.calls[0].response.resolve([{ identifier: "DEV-123", title: "Other" }]);
  await flush();
  f.key("DEV-12");
  f.key("\x13");
  assert.deepEqual(await settled(f.result), { type: "issue", value: "DEV-12" });
});

test("debounced search combines and ranks results without duplicate identifiers", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture();
  f.calls[0].response.resolve([{ identifier: "DEV-1", title: "Fix login" }]);
  await flush();
  f.key("l");
  f.key("o");
  f.key("g");
  assert.deepEqual(
    f.calls.map((call) => call.query),
    [""],
  );
  t.mock.timers.tick(1000);
  assert.deepEqual(
    f.calls.map((call) => call.query),
    ["", "log"],
  );
  assert.match(f.screen(), /Loading issues/);
  f.calls[1].response.resolve([
    { identifier: "dev-1", title: "Fix login updated" },
    { identifier: "DEV-2", title: "Login page" },
  ]);
  await flush();
  const screen = f.screen();
  assert.match(screen, /DEV-2.*Login page/);
  assert.match(screen, /dev-1.*Fix login updated/);
  assert.equal((screen.match(/dev-1/gi) ?? []).length, 1);
  assert.ok(screen.indexOf("DEV-2") < screen.indexOf("dev-1"));
  f.key("\r");
  assert.deepEqual(await settled(f.result), { type: "issue", value: "DEV-2" });
});

test("current authentication failure returns the preserved input for login", async () => {
  const f = fixture("DEV-42");
  f.calls[0].response.reject(f.auth);
  await flush();
  assert.deepEqual(await settled(f.result), { type: "login", query: "DEV-42" });
});

test("escape cancels and ignores late requests and scheduled searches", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture();
  f.key("a");
  f.key("b");
  f.key("\x1b");
  assert.equal(await settled(f.result), undefined);
  t.mock.timers.tick(1000);
  f.calls[0].response.reject(f.auth);
  await flush();
  assert.deepEqual(
    f.calls.map((call) => call.query),
    [""],
  );
});
