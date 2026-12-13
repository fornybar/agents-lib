import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fetchIssueContext,
  linearClient,
  resolveIssue,
} from "../src/linear.ts";
import type { LinearMcp } from "../src/mcp.ts";

const issue = {
  id: "DEV1-42",
  uuid: "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa",
  title: "Fixture",
  url: "https://linear.app/team/issue/DEV1-42",
};

test("issue context lists each relation with its direction, identifier, and title", async () => {
  const calls: { operation: string; args: Record<string, unknown> }[] = [];
  const api = async (operation: string, args: Record<string, unknown>) => {
    calls.push({ operation, args });
    if (operation === "get_issue")
      return {
        description: "Description text",
        relations: {
          blocks: [{ id: "DEV-2", title: "Downstream" }],
          blockedBy: [{ id: "DEV-3", title: "Upstream" }],
          relatedTo: [{ id: "DEV-4", title: "Related" }],
          duplicateOf: { id: "DEV-5", title: "Original" },
        },
      };
    if (operation === "list_comments")
      return { comments: [], hasNextPage: false, cursor: null };
    throw new Error(`Unexpected operation ${operation}`);
  };
  assert.equal(
    await fetchIssueContext(api, {
      id: issue.uuid,
      identifier: issue.id,
      title: issue.title,
      url: issue.url,
    }),
    `Linear issue DEV1-42: Fixture\n\n${issue.url}\n\nDescription:\nDescription text\n\nRelated issues:\nBlocks: DEV-2 — Downstream\nBlocked by: DEV-3 — Upstream\nRelated: DEV-4 — Related\nDuplicate of: DEV-5 — Original\n\nComments: none`,
  );
  assert.deepEqual(calls[0], {
    operation: "get_issue",
    args: { id: issue.uuid, fields: ["id", "description", "relations"] },
  });
});

const client = (result: unknown) =>
  linearClient({ call: async () => result } as unknown as LinearMcp);

test("issue references are normalized and invalid references never reach MCP", async () => {
  const ids: unknown[] = [];
  const api = async (_operation: string, args: Record<string, unknown>) => {
    ids.push(args.id);
    return issue;
  };
  for (const value of [
    " DEV1-42 ",
    "https://linear.app/team/issue/DEV1-42/title?view=all#details",
    "a0b1c2d3-1234-5678-9abc-123456789abc",
  ])
    await resolveIssue(api, value);
  assert.deepEqual(ids, [
    "DEV1-42",
    "DEV1-42",
    "a0b1c2d3-1234-5678-9abc-123456789abc",
  ]);
  for (const value of [
    "https://other.example/team/issue/DEV-42",
    "https://linear.app/team/issue/1DEV-42",
    "DEV-42 DEV-43",
  ])
    await assert.rejects(resolveIssue(api, value), /Provide one Linear issue/);
  assert.equal(ids.length, 3);
});

test("MCP results are parsed from text or structured content and errors fail closed", async () => {
  const text = { content: [{ type: "text", text: JSON.stringify(issue) }] };
  assert.equal((await resolveIssue(client(text), "DEV1-42")).id, issue.uuid);
  const structured = { content: [], structuredContent: issue };
  assert.equal(
    (await resolveIssue(client(structured), "DEV1-42")).identifier,
    "DEV1-42",
  );
  await assert.rejects(
    client({ ...text, isError: true })("get_issue", {}),
    /request failed/,
  );
  await assert.rejects(
    client({ content: [{ type: "text", text: "not json" }] })("get_issue", {}),
    /Invalid Linear MCP response/,
  );
});
