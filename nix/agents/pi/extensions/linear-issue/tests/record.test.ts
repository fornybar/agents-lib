import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  loadForkRecord,
  loadRecord,
  parseInherited,
  recordPath,
} from "../src/record.ts";

const issue = {
  id: "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa",
  identifier: "DEV-1",
  title: "Fixture",
  url: "https://linear.app/team/issue/DEV-1",
};

test("forks inherit the parent's choice and invalid records are rejected", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pi-linear-record-"));
  try {
    const parent = join(dir, "parent.jsonl");
    await writeFile(
      parent,
      JSON.stringify({ id: "parent" }) +
        "\n" +
        JSON.stringify({ id: "entry" }) +
        "\n",
    );
    const path = recordPath(dir, "parent");
    for (const costTracking of [false, true]) {
      const record = { version: 1, sessionId: "parent", issue, costTracking };
      await writeFile(path, JSON.stringify(record));
      assert.equal(
        (await loadRecord(path, "parent"))?.costTracking,
        costTracking,
      );
      assert.deepEqual(await loadForkRecord(parent, dir, "fork"), {
        version: 1,
        sessionId: "fork",
        issue,
        costTracking,
        inheritedEntryIds: ["entry"],
      });
    }
    await writeFile(
      path,
      JSON.stringify({ version: 1, sessionId: "parent", issue }),
    );
    await assert.rejects(
      loadRecord(path, "parent"),
      /Invalid Linear association/,
    );
    assert.throws(
      () =>
        parseInherited(
          JSON.stringify({ sessionId: "child", issue, costTracking: "yes" }),
        ),
      /Invalid inherited/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
