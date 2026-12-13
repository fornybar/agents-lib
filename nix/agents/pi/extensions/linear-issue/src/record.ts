import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";

const issueSchema = z
  .object({
    id: z.string().uuid(),
    identifier: z.string().min(1),
    title: z.string().min(1),
    url: z.string().min(1),
  })
  .passthrough();

const inheritedSchema = z
  .object({
    sessionId: z.string().min(1),
    issue: issueSchema,
    costTracking: z.boolean(),
    skipped: z.never().optional(),
  })
  .passthrough();

const skippedSchema = z
  .object({
    sessionId: z.string().min(1),
    skipped: z.literal(true),
    issue: z.never().optional(),
  })
  .passthrough();

const recordFields = {
  version: z.literal(1),
  inheritedEntryIds: z.array(z.string()).optional(),
};
const associationSchema = inheritedSchema.extend(recordFields);
const recordSchema = z.union([
  associationSchema,
  skippedSchema.extend(recordFields),
]);

export type AssociationRecord = z.infer<typeof associationSchema>;
export type SessionRecord = z.infer<typeof recordSchema>;
export type Issue = z.infer<typeof issueSchema>;

export function parseInherited(value: string) {
  const result = z
    .union([inheritedSchema, skippedSchema])
    .safeParse(JSON.parse(value));
  if (!result.success) throw new Error("Invalid inherited Linear association");
  return result.data;
}

export async function loadRecord(
  path: string,
  sessionId: string,
): Promise<SessionRecord | undefined> {
  try {
    const result = recordSchema.safeParse(
      JSON.parse(await readFile(path, "utf8")),
    );
    if (!result.success || result.data.sessionId !== sessionId)
      throw new Error("Invalid Linear association record");
    return result.data;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      return undefined;
    throw error;
  }
}

export function recordPath(directory: string, sessionId: string): string {
  return join(directory, `${encodeURIComponent(sessionId)}.json`);
}

export async function loadForkRecord(
  parentSession: string,
  directory: string,
  sessionId: string,
): Promise<SessionRecord> {
  const entries: unknown[] = (await readFile(parentSession, "utf8"))
    .split("\n")
    .filter(Boolean)
    .map((line): unknown => JSON.parse(line));
  const header = z.object({ id: z.string().min(1) }).safeParse(entries.shift());
  const inheritedEntries = z
    .array(z.object({ id: z.string() }))
    .safeParse(entries);
  if (!header.success || !inheritedEntries.success)
    throw new Error("Invalid fork source session");
  const parent = await loadRecord(
    recordPath(directory, header.data.id),
    header.data.id,
  );
  if (!parent)
    throw new Error(
      "Fork source has no Linear association; link the source before forking",
    );
  const inheritedEntryIds = inheritedEntries.data.map((entry) => entry.id);
  return parent.skipped
    ? { version: 1, sessionId, skipped: true, inheritedEntryIds }
    : {
        version: 1,
        sessionId,
        issue: parent.issue,
        costTracking: parent.costTracking,
        inheritedEntryIds,
      };
}

export async function saveRecord(
  path: string,
  record: SessionRecord,
): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temp = `${path}.${randomUUID()}.tmp`;
  await writeFile(temp, JSON.stringify(record), { mode: 0o600 });
  await rename(temp, path);
}
