import { randomUUID } from "node:crypto";
import type { EventBus, SessionEntry } from "@earendil-works/pi-coding-agent";
import { z } from "zod";
import { Marked, type Token } from "marked";
import type { LinearApi } from "./linear.ts";
import { saveRecord, type AssociationRecord } from "./record.ts";

const costReplySchema = z.object({
  version: z.literal(1),
  requestId: z.string(),
  success: z.literal(true),
  data: z.object({
    version: z.literal(1),
    childTotal: z.object({ cost: z.number().finite().nonnegative().lt(1e15) }),
  }),
});
const descriptionSchema = z.object({ description: z.string().nullable() });

export async function childCostRpc(
  events: EventBus,
  timeout = 5000,
  signal?: AbortSignal,
): Promise<number> {
  signal?.throwIfAborted();
  const requestId = randomUUID();
  const deadline = AbortSignal.timeout(timeout);
  const stop = signal ? AbortSignal.any([signal, deadline]) : deadline;
  let unsubscribe = () => {};
  try {
    return await new Promise<number>((resolve, reject) => {
      stop.addEventListener(
        "abort",
        () =>
          reject(
            signal?.aborted
              ? signal.reason
              : new Error("pi-subagents cost RPC unavailable"),
          ),
        { once: true },
      );
      unsubscribe = events.on(
        `subagents:rpc:v1:reply:${requestId}`,
        (reply) => {
          const parsed = costReplySchema.safeParse(reply);
          if (parsed.success && parsed.data.requestId === requestId)
            resolve(parsed.data.data.childTotal.cost);
          else reject(new Error("pi-subagents cost RPC failed"));
        },
      );
      events.emit("subagents:rpc:v1:request", {
        version: 1,
        requestId,
        method: "cost",
        params: {},
      });
    });
  } finally {
    unsubscribe();
  }
}

export function sessionCost(
  entries: SessionEntry[],
  inheritedEntryIds: readonly string[],
): number {
  const inherited = new Set(inheritedEntryIds);
  let total = 0;
  for (const entry of entries) {
    if (inherited.has(entry.id)) continue;
    const cost =
      entry.type === "message"
        ? entry.message.role === "assistant"
          ? entry.message.usage.cost.total
          : undefined
        : "usage" in entry
          ? entry.usage?.cost?.total
          : undefined;
    if (typeof cost === "number" && Number.isFinite(cost) && cost > 0)
      total += cost;
  }
  return total;
}

const markdown = new Marked({ gfm: true });
const footerStart = "### Session costs";
const rowPattern = /^`([A-Za-z0-9_-]+)`$/;
const amountPattern = /^\$([0-9]+\.[0-9]{6})$/;
const markerLine =
  /^[ \t]*#{1,6}[ \t]+[*_`\[]*Session costs(?![A-Za-z0-9_])[^\r\n]*[ \t]*\r?$/m;

function costAmount(record: AssociationRecord, total: number): bigint {
  if (
    !Number.isFinite(total) ||
    total < 0 ||
    total >= 1e15 ||
    !/^[A-Za-z0-9_-]+$/.test(record.sessionId)
  )
    throw new Error("Invalid cost or session ID");
  return amount(`$${total.toFixed(6)}`);
}

function amount(value: string): bigint {
  const match = value.match(amountPattern);
  if (!match) throw new Error("Malformed Linear cost amount");
  return BigInt(match[1].replace(".", ""));
}

function formatAmount(value: bigint): string {
  return `${value / 1000000n}.${String(value % 1000000n).padStart(6, "0")}`;
}

function renderFooter(rows: Map<string, bigint>): string {
  const entries = [...rows.entries()].sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  const total = entries.reduce((sum, [, cost]) => sum + cost, 0n);
  return `${footerStart}\n\n| Session | Cost (USD) |\n| --- | ---: |\n${entries.map(([id, cost]) => `| \`${id}\` | $${formatAmount(cost)} |\n`).join("")}| **Total** | **$${formatAmount(total)}** |`;
}

function cells(line: string): string[] {
  const text = line.trim();
  if (!/^ {0,3}\|/.test(line) || !text.endsWith("|"))
    throw new Error("Malformed Linear cost footer");
  return text
    .slice(1, -1)
    .split("|")
    .map((cell) => cell.trim());
}

function parseTable(raw: string): Map<string, bigint> {
  const [header, delimiter, ...lines] = raw.trimEnd().split("\n").map(cells);
  if (
    header?.length !== 2 ||
    header[0] !== "Session" ||
    header[1] !== "Cost (USD)" ||
    delimiter?.length !== 2 ||
    delimiter.some((cell) => !/^:?-{2,}:?$/.test(cell))
  )
    throw new Error("Malformed Linear cost footer");
  const rows = new Map<string, bigint>();
  let total: bigint | undefined;
  for (const row of lines) {
    if (row.length !== 2 || total !== undefined)
      throw new Error("Malformed Linear cost footer");
    if (row[0] === "**Total**") {
      const match = row[1].match(/^\*\*(\$[0-9]+\.[0-9]{6})\*\*$/);
      if (!match) throw new Error("Malformed Linear cost footer");
      total = amount(match[1]);
      continue;
    }
    const id = row[0].match(rowPattern)?.[1];
    if (!id || rows.has(id))
      throw new Error("Malformed or duplicate Linear cost session row");
    rows.set(id, amount(row[1]));
  }
  if (
    total === undefined ||
    total !== [...rows.values()].reduce((sum, cost) => sum + cost, 0n)
  )
    throw new Error("Malformed Linear cost total");
  return rows;
}

function inlineText(tokens: Token[]): string {
  return tokens
    .map((token) => {
      if (token.type === "html") return "";
      if ("tokens" in token && Array.isArray(token.tokens))
        return inlineText(token.tokens);
      return "text" in token && typeof token.text === "string"
        ? token.text
        : "";
    })
    .join("");
}

function hasMarker(text: string): boolean {
  if (markerLine.test(text)) return true;
  let found = false;
  markdown.walkTokens(markdown.lexer(text), (token) => {
    if (
      (["heading", "paragraph", "code", "html"].includes(token.type) &&
        markerLine.test(token.raw)) ||
      (token.type === "heading" &&
        Array.isArray(token.tokens) &&
        /^Session costs(?![A-Za-z0-9_])/i.test(
          inlineText(token.tokens).replace(/\s+/g, " ").trim(),
        )) ||
      (token.type === "table" &&
        token.header.length === 2 &&
        token.header[0].text.trim() === "Session" &&
        token.header[1].text.trim() === "Cost (USD)")
    )
      found = true;
  });
  return found;
}

function parseFooter(
  description: string,
): { raw: string; rows: Map<string, bigint>; current: boolean } | undefined {
  let text = "";
  const offsets = [0];
  for (let i = 0; i < description.length;) {
    const char = description[i++];
    if (char === "\r") {
      if (description[i] === "\n") i++;
      text += "\n";
    } else text += char;
    offsets.push(i);
  }
  const tokens = markdown.lexer(text);
  const isStart = (token: Token | undefined) =>
    token?.type === "heading" && token.raw.trim() === footerStart;
  const first = tokens.findIndex(isStart);
  if (first < 0) {
    const last = markdown.lexer(text + "\n\n" + footerStart).at(-1);
    if (hasMarker(text) || last?.type !== "heading" || last.raw !== footerStart)
      throw new Error("Malformed or ambiguous Linear cost footer");
    return undefined;
  }
  const suffix = tokens
    .slice(first)
    .map((token) => token.raw)
    .join("");
  const start = text.length - suffix.length;
  if (!text.endsWith(suffix) || hasMarker(text.slice(0, start)))
    throw new Error("Malformed or ambiguous Linear cost footer");
  const rows = new Map<string, bigint>();
  let count = 0;
  let position = start;
  let end = start;
  let i = first;
  const next = () => {
    const token = tokens[i++];
    position += token?.raw.length ?? 0;
    return token;
  };
  const skipSpace = () => {
    while (tokens[i]?.type === "space") next();
  };
  while (isStart(tokens[i])) {
    next();
    skipSpace();
    const tableStart = position;
    const table = next();
    if (table?.type !== "table")
      throw new Error("Malformed Linear cost footer");
    const raw =
      table.raw.match(/^(?: {0,3}\|[^\n]*(?:\n|$))+/)?.[0] ?? table.raw;
    for (const [id, cost] of parseTable(raw)) {
      if (rows.has(id) && rows.get(id) !== cost)
        throw new Error("Conflicting Linear cost session rows");
      rows.set(id, cost);
    }
    end = tableStart + raw.trimEnd().length;
    count++;
    if (table.raw.slice(raw.length).trim()) break;
    skipSpace();
  }
  if (hasMarker(text.slice(end)))
    throw new Error("Malformed or noncontiguous Linear cost footer");
  return {
    raw: description.slice(offsets[start], offsets[end]),
    rows,
    current: count === 1,
  };
}

export async function publishCost(
  api: LinearApi,
  path: string,
  record: AssociationRecord,
  cost: number,
): Promise<void> {
  const amountCost = costAmount(record, cost);
  await saveRecord(path, record);
  let failure: unknown;
  for (let attempt = 0; attempt <= 4; attempt++) {
    const issue = descriptionSchema.safeParse(
      await api("get_issue", {
        id: record.issue.id,
        fields: ["id", "description"],
      }),
    );
    if (!issue.success) throw new Error("Invalid Linear issue description");
    const description = issue.data.description || "";
    const footer = parseFooter(description);
    if (footer?.current && footer.rows.get(record.sessionId) === amountCost)
      return;
    if (attempt === 4) break;
    const rows = footer?.rows ?? new Map<string, bigint>();
    rows.set(record.sessionId, amountCost);
    const next = renderFooter(rows);
    const patch = footer
      ? { op: "replace", old_string: footer.raw, new_string: next }
      : { op: "append", text: "\n\n" + next };
    try {
      await api("save_issue", { id: record.issue.id, patch: [patch] });
    } catch (error) {
      failure = error;
    }
  }
  throw new Error("Linear cost footer synchronization failed after retries", {
    cause: failure,
  });
}
