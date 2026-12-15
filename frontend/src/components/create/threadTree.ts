import type { ThreadRecord } from "../../services/threads";

export type ThreadNode = { thread: ThreadRecord; children: ThreadNode[]; latest: number };

const activity = (thread: ThreadRecord) => {
  const time = Date.parse(thread.lastActivityAt);
  return Number.isFinite(time) ? time : 0;
};

/**
 * Nests forked threads under the thread they were forked from. A thread whose parent is not in
 * the list (hidden, or on a page not loaded yet) is a root, and so is any thread on a broken
 * `forkedFrom` loop. `latest` is the newest activity in the subtree; siblings sort by it, newest first.
 */
export function buildThreadTree(threads: ThreadRecord[], pinned: ReadonlySet<string> = new Set()): ThreadNode[] {
  const byId = new Map(threads.map((thread) => [thread.id, thread]));
  const parentOf = (thread: ThreadRecord) => {
    const parentId = thread.forkedFrom?.threadId;
    return parentId && parentId !== thread.id && byId.has(parentId) ? parentId : null;
  };
  const onLoop = (thread: ThreadRecord) => {
    const seen = new Set([thread.id]);
    for (let id = parentOf(thread); id; id = parentOf(byId.get(id)!)) {
      if (seen.has(id)) return true;
      seen.add(id);
    }
    return false;
  };
  const nodes = new Map(threads.map((thread) => [thread.id, { thread, children: [] as ThreadNode[], latest: activity(thread) }]));
  const roots: ThreadNode[] = [];
  for (const thread of threads) {
    const node = nodes.get(thread.id)!;
    const parentId = pinned.has(thread.id) || onLoop(thread) ? null : parentOf(thread);
    if (parentId) nodes.get(parentId)!.children.push(node); else roots.push(node);
  }
  const settle = (node: ThreadNode): number => {
    for (const child of node.children) node.latest = Math.max(node.latest, settle(child));
    node.children.sort((left, right) => right.latest - left.latest);
    return node.latest;
  };
  roots.forEach(settle);
  return roots.sort((left, right) => right.latest - left.latest);
}

/** Ids of the ancestors of `id`, nearest first; used to keep the open thread's groups expanded. */
export function ancestorIds(roots: ThreadNode[], id: string | null): string[] {
  if (!id) return [];
  const path: string[] = [];
  const walk = (nodes: ThreadNode[]): boolean => nodes.some((node) => {
    if (node.thread.id === id) return true;
    path.push(node.thread.id);
    if (walk(node.children)) return true;
    path.pop();
    return false;
  });
  return walk(roots) ? path.reverse() : [];
}
