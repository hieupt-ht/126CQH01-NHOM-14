import { api } from "./api";
import type { GenerationRecord, Page } from "./resources";

export type ThreadRecord = {
  id: string;
  title: string;
  createdAt: string;
  lastActivityAt: string;
  activeGenerationId: string | null;
  seedImageId: string | null;
  forkedFrom: { threadId: string; title?: string } | null;
  coverImageUrl: string | null;
};

const threadPath = (id: string) => "/threads/" + encodeURIComponent(id);
const withCursor = (path: string, cursor?: string) =>
  cursor ? path + "?cursor=" + encodeURIComponent(cursor) : path;

export function listThreads(cursor?: string): Promise<Page<ThreadRecord>> {
  return api<Page<ThreadRecord>>(withCursor("/threads", cursor));
}

export async function listPinnedThreads(ids: readonly string[], signal: AbortSignal): Promise<ThreadRecord[]> {
  const items: ThreadRecord[] = [];
  for (let offset = 0; offset < ids.length; offset += 100) {
    const params = new URLSearchParams({ ids: ids.slice(offset, offset + 100).join(",") });
    items.push(...await api<ThreadRecord[]>("/threads/pinned?" + params, { signal }));
  }
  return items;
}

export function getThread(id: string): Promise<ThreadRecord> {
  return api<ThreadRecord>(threadPath(id));
}

export function listThreadGenerations(id: string, cursor?: string): Promise<Page<GenerationRecord>> {
  return api<Page<GenerationRecord>>(withCursor(threadPath(id) + "/generations", cursor));
}

export async function threadAsMarkdown(thread: ThreadRecord): Promise<string> {
  const prompts: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await listThreadGenerations(thread.id, cursor);
    prompts.push(...page.items.map(({ prompt }) => prompt));
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  const title = thread.title.replace(/\s+/g, " ");
  const blocks = prompts.reverse().map((prompt) =>
    prompt.split(/\r?\n/).map((line) => "> " + line).join("\n"));
  return ["# " + title, ...blocks].join("\n\n");
}

export function renameThread(id: string, title: string): Promise<ThreadRecord> {
  return api<ThreadRecord>(threadPath(id), {
    method: "PATCH",
    body: JSON.stringify({ title }),
  });
}

export async function hideThread(id: string): Promise<void> {
  await api<void>(threadPath(id), { method: "DELETE" });
}

export function forkThread(id: string, generationId: string): Promise<ThreadRecord> {
  return api<ThreadRecord>(threadPath(id) + "/fork", {
    method: "POST",
    body: JSON.stringify({ generationId }),
  });
}
