import { LinearMcp } from "./mcp.ts";
import { z } from "zod";
import type { Issue } from "./record.ts";

export type IssueSuggestion = {
  identifier: string;
  title: string;
  createdAt?: string | null;
};

export type LinearApi = (
  operation: string,
  args: Record<string, unknown>,
) => Promise<unknown>;

const resultSchema = z.object({
  isError: z.boolean().optional(),
  content: z
    .array(z.object({ type: z.string(), text: z.string().optional() }))
    .optional(),
  structuredContent: z.record(z.string(), z.unknown()).optional(),
});
const issueSchema = z.object({
  id: z.string().min(1),
  uuid: z.string().uuid(),
  title: z.string().min(1),
  url: z.string().min(1),
});

export function parseIssueReference(value: string): string | undefined {
  const text = value.trim();
  const match = text.match(
    /^https:\/\/linear\.app\/[^/]+\/issue\/([A-Za-z][A-Za-z0-9]*-\d+)(?:\/[^?#]*)?(?:[?#].*)?$/,
  );
  const id = match ? match[1] : text;
  if (
    /^(?:[A-Za-z][A-Za-z0-9]*-\d+|[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12})$/i.test(
      id,
    )
  )
    return id;
  return undefined;
}

export const displayText = (text: string) =>
  text.replace(/[\x00-\x1f\x7f-\x9f]/g, " ");

function mcpData(value: unknown): unknown {
  const result = resultSchema.safeParse(value);
  if (!result.success) throw new Error("Invalid Linear MCP response");
  if (result.data.isError)
    throw new Error("Linear MCP request failed; retry /linear");
  const text = result.data.content
    ?.filter((block) => block.type === "text")
    .map((block) => block.text ?? "")
    .join("\n");
  if (!text && result.data.structuredContent)
    return result.data.structuredContent;
  try {
    return JSON.parse(text ?? "") as unknown;
  } catch {
    throw new Error("Invalid Linear MCP response");
  }
}

export function linearClient(
  mcp: LinearMcp,
  timeout = 10000,
  signal?: AbortSignal,
  finishDispatched = false,
): LinearApi {
  return async (operation, args) => {
    signal?.throwIfAborted();
    const controller = new AbortController();
    const combined =
      signal && !finishDispatched
        ? AbortSignal.any([signal, controller.signal])
        : controller.signal;
    const timer = setTimeout(() => controller.abort(), timeout);
    let onAbort: (() => void) | undefined;
    try {
      const result = await Promise.race([
        mcp.call(operation, args, {
          signal: combined,
          dispatchSignal: signal,
          timeout,
        }),
        new Promise<never>((_, reject) => {
          onAbort = () => reject(new Error("Linear MCP request timed out"));
          if (combined.aborted) onAbort();
          else combined.addEventListener("abort", onAbort, { once: true });
        }),
      ]);
      if (!finishDispatched) signal?.throwIfAborted();
      return mcpData(result);
    } finally {
      clearTimeout(timer);
      if (onAbort) combined.removeEventListener("abort", onAbort);
    }
  };
}

export async function searchIssues(
  api: LinearApi,
  query: string,
): Promise<IssueSuggestion[]> {
  const result = z
    .object({
      issues: z.array(
        z.object({
          id: z.string().min(1),
          title: z.string().min(1),
          createdAt: z.string().nullish(),
        }),
      ),
    })
    .safeParse(
      await api("list_issues", {
        ...(query ? { query } : { assignee: "me" }),
        fields: ["id", "title", "createdAt"],
        limit: 30,
      }),
    );
  if (!result.success) throw new Error("Invalid Linear issue search response");
  return result.data.issues.map(({ id, title, createdAt }) => ({
    identifier: id,
    title,
    createdAt,
  }));
}

const commentsPageSchema = z.object({
  comments: z.array(
    z.object({
      body: z.string(),
      author: z
        .union([
          z.string(),
          z.object({
            name: z.string().nullish(),
            displayName: z.string().nullish(),
            id: z.string().nullish(),
          }),
        ])
        .nullish(),
      createdAt: z.string().nullish(),
    }),
  ),
  hasNextPage: z.boolean(),
  cursor: z.string().nullish(),
});

export async function fetchIssueContext(
  api: LinearApi,
  issue: Issue,
): Promise<string> {
  const relatedIssue = z.object({ id: z.string(), title: z.string() });
  const context = z
    .object({
      description: z.string().nullable(),
      relations: z.object({
        blocks: z.array(relatedIssue),
        blockedBy: z.array(relatedIssue),
        relatedTo: z.array(relatedIssue),
        duplicateOf: relatedIssue.nullable(),
      }),
    })
    .safeParse(
      await api("get_issue", {
        id: issue.id,
        fields: ["id", "description", "relations"],
      }),
    );
  if (!context.success) throw new Error("Invalid Linear issue context");
  const { relations } = context.data;
  const related = [
    ...relations.blocks.map((item) => `Blocks: ${item.id} — ${item.title}`),
    ...relations.blockedBy.map(
      (item) => `Blocked by: ${item.id} — ${item.title}`,
    ),
    ...relations.relatedTo.map((item) => `Related: ${item.id} — ${item.title}`),
    ...(relations.duplicateOf
      ? [
          `Duplicate of: ${relations.duplicateOf.id} — ${relations.duplicateOf.title}`,
        ]
      : []),
  ];
  const comments: string[] = [];
  const cursors = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < 1000; page++) {
    const result = commentsPageSchema.safeParse(
      await api("list_comments", {
        issueId: issue.id,
        limit: 100,
        orderBy: "createdAt",
        ...(cursor ? { cursor } : {}),
      }),
    );
    if (!result.success) throw new Error("Invalid Linear comments response");
    for (const comment of result.data.comments) {
      const author =
        typeof comment.author === "string"
          ? comment.author
          : comment.author?.displayName ||
            comment.author?.name ||
            comment.author?.id;
      const heading = [author, comment.createdAt].filter(Boolean).join(" · ");
      comments.push(`${heading || "Unknown author"}\n${comment.body}`);
    }
    if (!result.data.hasNextPage)
      return [
        `Linear issue ${issue.identifier}: ${issue.title}`,
        issue.url,
        `Description:\n${context.data.description ?? ""}`,
        related.length
          ? `Related issues:\n${related.join("\n")}`
          : "Related issues: none",
        comments.length
          ? `Comments:\n${comments.join("\n\n")}`
          : "Comments: none",
      ].join("\n\n");
    const next = result.data.cursor;
    if (!next || cursors.has(next))
      throw new Error("Invalid Linear comments cursor");
    cursors.add(next);
    cursor = next;
  }
  throw new Error("Linear comments exceed the page limit");
}

export async function resolveIssue(
  api: LinearApi,
  value: string,
): Promise<Issue> {
  const id = parseIssueReference(value);
  if (!id) throw new Error("Provide one Linear issue identifier or URL");
  const parsed = issueSchema.safeParse(
    await api("get_issue", {
      id,
      fields: ["id", "uuid", "title", "url"],
    }),
  );
  if (!parsed.success)
    throw new Error("Linear issue not found or invalid response");
  return {
    id: parsed.data.uuid,
    identifier: parsed.data.id,
    title: parsed.data.title,
    url: parsed.data.url,
  };
}
