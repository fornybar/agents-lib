import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { publishCost, sessionCost } from "../src/cost.ts";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { LinearApi } from "../src/linear.ts";
import type { AssociationRecord } from "../src/record.ts";

const issueId = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";

async function fixture(
  fn: (path: string, record: AssociationRecord) => Promise<void>,
) {
  const directory = await mkdtemp(join(tmpdir(), "linear-mcp-test-"));
  try {
    await fn(join(directory, "record.json"), {
      version: 1,
      sessionId: "root",
      costTracking: true,
      issue: {
        id: issueId,
        identifier: "DEV-42",
        title: "Fixture",
        url: "https://linear.app/team/issue/DEV-42",
      },
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const seed =
  "### Session costs\n\n| Session | Cost (USD) |\n| --- | ---: |\n| **Total** | **$0.000000** |";
const row = (id: string, cost: string) => `| \`${id}\` | ${cost} |`;

type CostPatch =
  | { op: "append"; text: string }
  | { op: "replace"; old_string: string; new_string: string };
type SaveArgs = { id: string; patch: CostPatch[] };

function server(description: string | null = "User requirements\n\n" + seed) {
  const writes: SaveArgs[] = [];
  const state = { description };
  const api: LinearApi = async (name, args) => {
    assert.ok(args.id === issueId || args.id === "DEV-42");
    if (name === "get_issue")
      return { id: issueId, description: state.description };
    assert.equal(name, "save_issue");
    assert.ok(Array.isArray(args.patch));
    writes.push(args as SaveArgs);
    for (const patch of args.patch as CostPatch[]) {
      if (patch.op === "append") {
        state.description = (state.description || "") + patch.text;
      } else {
        assert.equal(patch.op, "replace");
        assert.ok(state.description !== null);
        if (state.description.split(patch.old_string).length !== 2)
          throw new Error("anchor conflict");
        state.description = state.description.replace(
          patch.old_string,
          () => patch.new_string,
        );
      }
    }
    return { success: true };
  };
  return { state, writes, api };
}

test("publishes the aggregate cost and rejects invalid costs before saving", async () =>
  fixture(async (path, record) => {
    const s = server();
    for (const invalid of [NaN, -1, Infinity, 1e15]) {
      await assert.rejects(
        publishCost(s.api, path, record, invalid),
        /Invalid/,
      );
    }
    assert.equal(s.writes.length, 0);
    await assert.rejects(readFile(path), { code: "ENOENT" });

    await publishCost(s.api, path, record, 3.5);
    assert.equal(
      s.state.description,
      "User requirements\n\n### Session costs\n\n| Session | Cost (USD) |\n| --- | ---: |\n| `root` | $3.500000 |\n| **Total** | **$3.500000** |",
    );
    const writes = s.writes.length;
    await publishCost(s.api, path, record, 3.5);
    assert.equal(s.writes.length, writes);
  }));

test("concurrent processes merge rows after exact footer conflict and retain human edits", async () =>
  fixture(async (path, record) => {
    const s = server();
    let arrived = 0;
    let release!: () => void;
    const bothRead = new Promise<void>((resolve) => {
      release = resolve;
    });
    const api: LinearApi = async (name, args) => {
      const response = await s.api(name, args);
      if (name === "get_issue" && ++arrived <= 2) {
        if (arrived === 2) {
          s.state.description = "Edited requirements\n\n" + seed;
          release();
        }
        await bothRead;
      }
      return response;
    };
    await Promise.all([
      publishCost(api, path, record, 0.100001),
      publishCost(
        api,
        path + ".other",
        { ...record, sessionId: "other" },
        0.200002,
      ),
    ]);
    assert.equal(
      s.state.description,
      "Edited requirements\n\n### Session costs\n\n| Session | Cost (USD) |\n| --- | ---: |\n| `other` | $0.200002 |\n| `root` | $0.100001 |\n| **Total** | **$0.300003** |",
    );
  }));

test("lost successful update response does not duplicate the cost row", async () =>
  fixture(async (path, record) => {
    const s = server();
    const api: LinearApi = async (name, args) => {
      const response = await s.api(name, args);
      if (name === "save_issue") throw new Error("lost response");
      return response;
    };
    await publishCost(api, path, record, 1.0);
    assert.equal(
      s.state.description,
      "User requirements\n\n### Session costs\n\n| Session | Cost (USD) |\n| --- | ---: |\n| `root` | $1.000000 |\n| **Total** | **$1.000000** |",
    );
  }));

test("simultaneous initializers merge contiguous footer rows and preserve human description", async () =>
  fixture(async (path, record) => {
    for (const description of ["", "User requirements"]) {
      const s = server(description);
      let reads = 0;
      let release!: () => void;
      const bothRead = new Promise<void>((resolve) => {
        release = resolve;
      });
      const api: LinearApi = async (name, args) => {
        const response = await s.api(name, args);
        if (name === "get_issue" && ++reads <= 2) {
          if (reads === 2) release();
          await bothRead;
        }
        return response;
      };
      const results = await Promise.allSettled([
        publishCost(api, path, record, 1.0),
        publishCost(
          api,
          path + ".other",
          { ...record, sessionId: "other" },
          2.0,
        ),
      ]);
      const expected =
        description +
        "\n\n### Session costs\n\n| Session | Cost (USD) |\n| --- | ---: |\n| `other` | $2.000000 |\n| `root` | $1.000000 |\n| **Total** | **$3.000000** |";
      assert.equal(s.state.description, expected);
      for (const result of results) assert.equal(result.status, "fulfilled");
    }
  }));

test("publishes costs in place and preserves content after the table", async () =>
  fixture(async (path, record) => {
    const updated =
      "### Session costs\n\n| Session | Cost (USD) |\n| --- | ---: |\n| `root` | $1.000000 |\n| **Total** | **$1.000000** |";
    for (const suffix of [
      "\nHuman text after footer",
      "\n\nHuman text after footer\n\n### Follow-up\n\n- Keep this",
      "\n\n### Follow-up\n\n| Item | Status |\n| --- | --- |\n| Work | Done |\n",
    ]) {
      for (const newline of ["\n", "\r\n", "\r"]) {
        const before = "User requirements\n\n";
        const description = (before + seed + suffix).replaceAll("\n", newline);
        const s = server(description);
        await publishCost(s.api, path, record, 1.0);
        assert.equal(
          s.state.description,
          before.replaceAll("\n", newline) +
            updated +
            suffix.replaceAll("\n", newline),
        );
        assert.deepEqual(s.writes, [
          {
            id: issueId,
            patch: [
              {
                op: "replace",
                old_string: seed.replaceAll("\n", newline),
                new_string: updated,
              },
            ],
          },
        ]);
        await publishCost(s.api, path, record, 1.0);
        assert.equal(s.writes.length, 1);
      }
    }
  }));

test("malformed, duplicate, noncontiguous or incorrect-total footers refuse changes", async () =>
  fixture(async (path, record) => {
    for (const description of [
      seed + "\nHuman text between footers\n" + seed,
      seed + "\n\nHuman text between footers\n\n" + seed,
      seed + "\n\n### **Session costs**\n\n" + seed,
      seed + "\n" + row("extra", "$1.000000"),
      seed.replace("$0.000000", "$9.000000"),
      seed
        .replace(
          "| **Total**",
          row("x", "$1.000000") +
            "\n" +
            row("x", "$1.000000") +
            "\n| **Total**",
        )
        .replace("$0.000000", "$1.000000"),
      seed.replace("| Session |", "| Other |"),
      seed.replace("| **Total** | **$0.000000** |", ""),
    ]) {
      const s = server(description);
      await assert.rejects(
        publishCost(s.api, path, record, 1.0),
        /Malformed|ambiguous|duplicate/,
      );
      assert.equal(s.state.description, description);
      assert.equal(s.writes.length, 0);
    }
  }));

test("session cost includes model usage and excludes inherited entries", () => {
  const entries = [
    {
      id: "inherited",
      type: "message",
      message: { role: "assistant", usage: { cost: { total: 100 } } },
    },
    {
      id: "assistant",
      type: "message",
      message: { role: "assistant", usage: { cost: { total: 2 } } },
    },
    {
      id: "user",
      type: "message",
      message: { role: "user", usage: { cost: { total: 100 } } },
    },
    { id: "warm", type: "usage", usage: { cost: { total: 3 } } },
    { id: "summary", type: "branch_summary", usage: { cost: { total: 5 } } },
    { id: "compact", type: "compaction", usage: { cost: { total: 7 } } },
    ...[NaN, Infinity, -1, 0].map((total, i) => ({
      id: String(i),
      type: "usage",
      usage: { cost: { total } },
    })),
  ] as unknown as SessionEntry[];
  assert.equal(sessionCost(entries, ["inherited"]), 17);
  assert.equal(sessionCost(entries, ["inherited", "warm", "summary"]), 9);
});
