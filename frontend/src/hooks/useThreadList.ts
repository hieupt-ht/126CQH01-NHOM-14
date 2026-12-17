import { useCallback, useEffect, useRef, useState } from "react";
import { listPinnedThreads, listThreads, type ThreadRecord } from "../services/threads";

/**
 * Sidebar thread list. The server orders by the mutable `lastActivityAt`, so a cursor taken
 * before a submit can skip a thread that moved to the top. `refresh()` therefore always reloads
 * the FIRST page instead of appending.
 */
export function useThreadList(pinned: ReadonlySet<string>) {
  const [threads, setThreads] = useState<ThreadRecord[]>([]);
  const [pinnedThreads, setPinnedThreads] = useState<ThreadRecord[]>([]);
  const [pinnedError, setPinnedError] = useState("");
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const loadingMore = useRef(false);
  const generation = useRef(0);

  useEffect(() => {
    const current = ++generation.current;
    setLoading(true);
    setError("");
    listThreads()
      .then((page) => {
        if (current !== generation.current) return;
        setThreads(page.items);
        setCursor(page.nextCursor);
      })
      .catch((reason) => {
        if (current !== generation.current) return;
        setError(reason instanceof Error ? reason.message : "Không tải được danh sách cuộc.");
      })
      .finally(() => {
        if (current === generation.current) setLoading(false);
      });
  }, [revision]);

  useEffect(() => {
    const controller = new AbortController();
    const ids = [...pinned].filter((id) => /^[a-f0-9]{24}$/.test(id));
    setPinnedError("");
    if (!ids.length) {
      setPinnedThreads([]);
    } else {
      void listPinnedThreads(ids, controller.signal).then((items) => {
        if (!controller.signal.aborted) setPinnedThreads(items);
      }).catch(() => {
        if (!controller.signal.aborted) setPinnedError("Không tải được cuộc đã ghim. Hãy mở lại trang để thử lại.");
      });
    }
    return () => controller.abort();
  }, [pinned, revision]);

  const loadMore = useCallback(() => {
    if (!cursor || loadingMore.current) return;
    loadingMore.current = true;
    const current = generation.current;
    setLoading(true);
    listThreads(cursor)
      .then((page) => {
        if (current !== generation.current) return;
        setThreads((items) => {
          const known = new Set(items.map((item) => item.id));
          return [...items, ...page.items.filter((item) => !known.has(item.id))];
        });
        setCursor(page.nextCursor);
      })
      .catch((reason) => {
        if (current !== generation.current) return;
        setError(reason instanceof Error ? reason.message : "Không tải thêm được danh sách cuộc.");
      })
      .finally(() => {
        loadingMore.current = false;
        if (current === generation.current) setLoading(false);
      });
  }, [cursor]);

  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  const upsert = useCallback((thread: ThreadRecord) => {
    setThreads((items) => items.some((item) => item.id === thread.id)
      ? items.map((item) => (item.id === thread.id ? thread : item))
      : [thread, ...items]);
    setPinnedThreads((items) => items.map((item) => item.id === thread.id ? thread : item));
  }, []);
  const remove = useCallback((id: string) => {
    setThreads((items) => items.filter((item) => item.id !== id));
    setPinnedThreads((items) => items.filter((item) => item.id !== id));
  }, []);

  const loadedIds = new Set(threads.map(({ id }) => id));
  const visible = [...threads, ...pinnedThreads.filter(({ id }) => pinned.has(id) && !loadedIds.has(id))];
  return { threads: visible, loading, error: error || pinnedError, loadMore, hasMore: cursor !== null, refresh, upsert, remove };
}
