import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import Icon from "../ui/Icon";
import PrivateImage from "../library/PrivateImage";
import TimelineEntry, { statusLabels } from "./TimelineEntry";
import type { GenerationRecord, ImageRecord } from "../../services/resources";
import type { ThreadRecord } from "../../services/threads";

const BOTTOM_SLACK_PX = 80;

export default function ThreadTimeline({
  entries, thread, hasOlder, loadOlder, onFork, onMotion, forkingId = null, seedImage = null, seedDeleted = false, empty, composer, scrollToLatest,
}: {
  entries: GenerationRecord[];
  thread: ThreadRecord | null;
  hasOlder: boolean;
  /** Resolves to the number of entries prepended. */
  loadOlder(): Promise<number>;
  onFork(generationId: string): void;
  /** Switches the composer to motion mode for a saved image. */
  onMotion?(imageId: string, prompt: string): void;
  forkingId?: string | null;
  seedImage?: ImageRecord | null;
  seedDeleted?: boolean;
  /** Shown when there is nothing to display (new thread, preview, empty thread). */
  empty?: ReactNode;
  composer: ReactNode;
  scrollToLatest: number;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const restore = useRef<{ height: number; top: number; firstId: string | undefined } | null>(null);
  const loadingOlder = useRef(false);
  const lastId = useRef<string | undefined>(undefined);
  const statuses = useRef(new Map<string, GenerationRecord["status"]>());
  const latestRequest = useRef(scrollToLatest);
  const [showLatest, setShowLatest] = useState(false);
  const [olderBusy, setOlderBusy] = useState(false);
  const [announcement, setAnnouncement] = useState("");

  const requestOlder = async () => {
    const box = scroller.current;
    if (!box || !hasOlder || loadingOlder.current) return;
    loadingOlder.current = true;
    setOlderBusy(true);
    // Keep the visible entry in place: restore by the change in scrollHeight after prepending.
    const snapshot = { height: box.scrollHeight, top: box.scrollTop, firstId: entries[0]?.id };
    restore.current = snapshot;
    let added = 0;
    try { added = await loadOlder(); } finally {
      // Nothing prepended (empty page or failed read): drop the snapshot so it cannot snap later.
      if (!added && restore.current === snapshot) restore.current = null;
      loadingOlder.current = false;
      setOlderBusy(false);
    }
  };
  const older = useRef(requestOlder);
  useLayoutEffect(() => { older.current = requestOlder; });

  useEffect(() => {
    const box = scroller.current, target = sentinel.current;
    if (!box || !target || !hasOlder) return;
    const observer = new IntersectionObserver((items) => {
      if (items.some((item) => item.isIntersecting)) void older.current();
    }, { root: box, rootMargin: "120px 0px 0px 0px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [hasOlder]);

  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box) return;
    const newest = entries.at(-1)?.id;
    const jumpRequested = latestRequest.current !== scrollToLatest;
    latestRequest.current = scrollToLatest;
    // Apply the snapshot only on the render that actually prepended (first entry changed), not on
    // an unrelated poll update that lands while the older page is loading.
    if (restore.current && entries[0]?.id !== restore.current.firstId) {
      box.scrollTop = restore.current.top + (box.scrollHeight - restore.current.height);
      restore.current = null;
    } else if (restore.current) {
      // Waiting for the prepend; keep the reader's position untouched.
    } else if (jumpRequested || (newest !== lastId.current && atBottom.current)) {
      box.scrollTop = box.scrollHeight;
    }
    lastId.current = newest;
  }, [entries, scrollToLatest]);

  // Images load after layout; stay pinned to the bottom only if the reader already was there.
  useEffect(() => {
    const box = scroller.current, content = list.current;
    if (!box || !content) return;
    const observer = new ResizeObserver(() => {
      if (atBottom.current && !restore.current) box.scrollTop = box.scrollHeight;
      setShowLatest(box.scrollHeight - box.scrollTop - box.clientHeight >= BOTTOM_SLACK_PX);
    });
    observer.observe(content);
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const known = statuses.current;
    const changed = entries.filter((job) => known.has(job.id) && known.get(job.id) !== job.status);
    entries.forEach((job) => known.set(job.id, job.status));
    if (changed.length) {
      setAnnouncement(changed.map((job) => `${statusLabels[job.status]}: ${job.prompt.slice(0, 60)}`).join(". "));
    }
  }, [entries]);

  const forked = Boolean(thread?.forkedFrom || thread?.seedImageId);
  return (<>
    <div className="chat-timeline" ref={scroller} tabIndex={0} aria-label="Các lần tạo trong cuộc"
      onScroll={(event) => {
        const box = event.currentTarget;
        atBottom.current = box.scrollHeight - box.scrollTop - box.clientHeight < BOTTOM_SLACK_PX;
        setShowLatest(!atBottom.current);
      }}>
      <div ref={list} className="chat-timeline__body">
        <div className="chat-timeline__content">
          {hasOlder && (
            <div ref={sentinel} className="chat-timeline__older">
              <button type="button" className="studio-button studio-button--subtle" disabled={olderBusy}
                onClick={() => { void requestOlder(); }}>
                <Icon name="history" size={14} />{olderBusy ? "Đang tải…" : "Tải các lần tạo cũ hơn"}
              </button>
            </div>
          )}
          {forked && !hasOlder && (
            <section className="chat-seed" aria-label="Ảnh khởi đầu của cuộc tách">
              {thread?.seedImageId && (seedDeleted ? (
                <div className="chat-entry__placeholder chat-seed__image"><Icon name="image" size={18} /><strong>Ảnh khởi đầu đã bị xóa</strong></div>
              ) : seedImage ? (
                <PrivateImage src={seedImage.contentUrl} title={(seedImage.prompt || seedImage.title).slice(0, 100)} className="chat-seed__image" />
              ) : null)}
              <p>
                <Icon name="copy" size={14} />
                {thread?.forkedFrom?.title ? (
                  <>Tách từ cuộc <a href={"/app/create/" + encodeURIComponent(thread.forkedFrom.threadId)}>{thread.forkedFrom.title}</a></>
                ) : "Tách từ một cuộc khác"}
              </p>
            </section>
          )}
          {entries.length === 0 && !forked ? empty : (
            <ol className="chat-timeline__list">
              {entries.map((job) => (
                <TimelineEntry key={job.id} job={job} onFork={onFork} onMotion={onMotion} forking={forkingId === job.id} />
              ))}
            </ol>
          )}
        </div>
        {composer}
      </div>
    </div>
    {showLatest && <button type="button" className="studio-button studio-button--subtle chat-timeline__latest" onClick={() => {
      const box = scroller.current;
      if (!box) return;
      box.focus({ preventScroll: true });
      box.scrollTop = box.scrollHeight;
    }}>
      <Icon name="chevron" size={16} />Về cuối cuộc trò chuyện
    </button>}
    <p className="sr-only" aria-live="polite">{announcement}</p>
  </>);
}
