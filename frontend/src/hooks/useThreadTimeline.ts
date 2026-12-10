import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "../services/api";
import { getThread, listThreadGenerations, type ThreadRecord } from "../services/threads";
import { UI_PREVIEW } from "../services/uiPreview";
import type { GenerationRecord, ImageRecord } from "../services/resources";

export const POLL_INTERVAL_MS = 3000;
const UNFINISHED: GenerationRecord["status"][] = ["queued", "processing", "saving"];
export const isUnfinished = (job: GenerationRecord) => UNFINISHED.includes(job.status);

type SeedState = { image: ImageRecord | null; deleted: boolean };

/**
 * Timeline of one thread, oldest → newest. Reads only: opening or scrolling a thread never
 * creates a generation, and a polling error only retries the status read.
 */
export function useThreadTimeline(threadId: string | null) {
  const [entries, setEntries] = useState<GenerationRecord[]>([]);
  const [thread, setThread] = useState<ThreadRecord | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(threadId));
  const [error, setError] = useState("");
  const [pollError, setPollError] = useState("");
  const [notFound, setNotFound] = useState(false);
  const [seed, setSeed] = useState<SeedState>({ image: null, deleted: false });
  const [revision, setRevision] = useState(0);
  const loadedFor = useRef<string | null>(null);
  const entriesRef = useRef<GenerationRecord[]>([]);
  useEffect(() => { entriesRef.current = entries; }, [entries]);

  useEffect(() => {
    loadedFor.current = null;
    setEntries([]);
    setThread(null);
    setCursor(null);
    setError("");
    setPollError("");
    setNotFound(false);
    setSeed({ image: null, deleted: false });
    if (!threadId) { setLoading(false); return; }
    if (UI_PREVIEW) { setLoading(false); setNotFound(true); return; }
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const [record, page] = await Promise.all([getThread(threadId), listThreadGenerations(threadId)]);
        const items = [...page.items].reverse();
        // A reopened page keeps following the thread's running job without creating one.
        if (record.activeGenerationId && !items.some((item) => item.id === record.activeGenerationId)) {
          try {
            items.push(await api<GenerationRecord>("/generations/" + encodeURIComponent(record.activeGenerationId)));
          } catch { /* The next thread reload shows it; never retry a submit from here. */ }
        }
        if (cancelled) return;
        loadedFor.current = threadId;
        setThread(record);
        setEntries(items);
        setCursor(page.nextCursor);
        if (record.seedImageId) {
          try {
            const image = await api<ImageRecord>("/images/" + encodeURIComponent(record.seedImageId));
            if (!cancelled) setSeed({ image, deleted: false });
          } catch (reason) {
            if (!cancelled) setSeed({ image: null, deleted: reason instanceof ApiError && reason.status === 404 });
          }
        }
      } catch (reason) {
        if (cancelled) return;
        if (reason instanceof ApiError && reason.status === 404) setNotFound(true);
        else setError(reason instanceof Error ? reason.message : "Không tải được cuộc tạo ảnh.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [threadId, revision]);

  /** Resolves to the number of entries prepended (0 when nothing was added or the read failed). */
  const loadOlder = useCallback(async (): Promise<number> => {
    if (!threadId || !cursor || loadedFor.current !== threadId) return 0;
    try {
      const page = await listThreadGenerations(threadId, cursor);
      if (loadedFor.current !== threadId) return 0;
      const known = new Set(entriesRef.current.map((item) => item.id));
      const added = [...page.items].reverse().filter((item) => !known.has(item.id));
      setEntries((items) => {
        const current = new Set(items.map((item) => item.id));
        return [...added.filter((item) => !current.has(item.id)), ...items];
      });
      setCursor(page.nextCursor);
      return added.length;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Không tải được các lần tạo cũ hơn.");
      return 0;
    }
  }, [threadId, cursor]);

  const append = useCallback((job: GenerationRecord) => {
    setEntries((items) => items.some((item) => item.id === job.id) ? items : [...items, job]);
  }, []);
  const replace = useCallback((job: GenerationRecord) => {
    setEntries((items) => items.map((item) => (item.id === job.id ? job : item)));
  }, []);
  const reload = useCallback(() => setRevision((value) => value + 1), []);

  // Poll every unfinished entry. Errors are shown and the read is retried; no job is created.
  const unfinishedIds = entries.filter(isUnfinished).map((item) => item.id).join(",");
  useEffect(() => {
    if (!unfinishedIds || UI_PREVIEW) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      const results = await Promise.allSettled(unfinishedIds.split(",").map((id) =>
        api<GenerationRecord>("/generations/" + encodeURIComponent(id))));
      if (cancelled) return;
      let failure = "";
      for (const result of results) {
        if (result.status === "fulfilled") replace(result.value);
        else failure = result.reason instanceof Error ? result.reason.message : "Không đọc được trạng thái.";
      }
      setPollError(failure ? failure + " Đang thử đọc lại trạng thái; không tạo yêu cầu mới." : "");
      timer = setTimeout(tick, POLL_INTERVAL_MS);
    };
    timer = setTimeout(tick, POLL_INTERVAL_MS);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [unfinishedIds, replace]);

  return {
    entries, thread, loading, error, notFound, loadOlder, hasOlder: cursor !== null, append, replace,
    pollError, seedImage: seed.image, seedDeleted: seed.deleted, reload,
  };
}
