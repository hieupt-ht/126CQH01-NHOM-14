import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Icon from "../ui/Icon";
import { trapDialogFocus } from "../ui/dialogFocus";
import "../library/ImageActionDialog.css";
import type { ThreadRecord } from "../../services/threads";
import { usePersistentSet } from "../../hooks/usePersistentFlag";
import { ancestorIds, buildThreadTree, type ThreadNode } from "./threadTree";

const MAX_TITLE_LENGTH = 120;
const DAY_MS = 86_400_000;
const dayKey = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit",
});
const dayNumber = (date: Date) => Date.parse(dayKey.format(date) + "T00:00:00Z") / DAY_MS;
const GROUPS = ["Hôm nay", "Hôm qua", "7 ngày trước", "Cũ hơn"] as const;

/** Groups by calendar day in Vietnam time, whatever the browser time zone is. */
function groupOf(lastActivityAt: string, today: number) {
  const time = Date.parse(lastActivityAt);
  if (!Number.isFinite(time)) return GROUPS[3];
  const age = today - dayNumber(new Date(time));
  return age <= 0 ? GROUPS[0] : age === 1 ? GROUPS[1] : age <= 7 ? GROUPS[2] : GROUPS[3];
}

type Props = {
  threads: ThreadRecord[];
  activeId: string | null;
  onNew(): void;
  onRename(id: string, title: string): Promise<void> | void;
  onHide(id: string): Promise<void> | void;
  loadMore(): void;
  hasMore: boolean;
  loading: boolean;
  error?: string;
  /** Distinguishes element ids when the list is rendered twice (desktop column and mobile drawer). */
  idPrefix?: string;
  footer?: ReactNode;
};

function RenameField({ thread, onSave, onCancel }: {
  thread: ThreadRecord;
  onSave(title: string): Promise<void>;
  onCancel(): void;
}) {
  const [title, setTitle] = useState(thread.title);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const value = title.trim();
    if (!value || value.length > MAX_TITLE_LENGTH) { setError(`Tên cuộc cần từ 1 đến ${MAX_TITLE_LENGTH} ký tự.`); return; }
    if (value === thread.title) { onCancel(); return; }
    setBusy(true);
    setError("");
    try { await onSave(value); } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Không đổi được tên cuộc.");
      setBusy(false);
    }
  };
  return (
    <div className="chat-thread__rename">
      <input autoFocus value={title} maxLength={MAX_TITLE_LENGTH} disabled={busy} aria-label="Tên mới của cuộc"
        aria-invalid={Boolean(error)}
        onChange={(event) => { setTitle(event.target.value); setError(""); }}
        onKeyDown={(event) => {
          if (event.key === "Enter") { event.preventDefault(); void save(); }
          if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onCancel(); }
        }} />
      <span className="chat-thread__rename-hint">{busy ? "Đang lưu…" : "Enter để lưu, Esc để hủy"}</span>
      {error && <span className="chat-thread__error" role="alert">{error}</span>}
    </div>
  );
}

export default function ThreadSidebar({
  threads, activeId, onNew, onRename, onHide, loadMore, hasMore, loading, error = "", idPrefix = "thread", footer,
}: Props) {
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [closed, setClosed] = usePersistentSet("flux.threads.collapsed");
  const treeRoots = useMemo(() => buildThreadTree(threads), [threads]);
  // Opening a forked thread expands the groups above it once; the user can still close them later.
  const ancestorKey = ancestorIds(treeRoots, activeId).join(",");
  useEffect(() => {
    for (const id of ancestorKey ? ancestorKey.split(",") : []) setClosed(id, false);
  }, [ancestorKey, setClosed]);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [hiding, setHiding] = useState<ThreadRecord | null>(null);
  const [hideBusy, setHideBusy] = useState(false);
  const [hideError, setHideError] = useState("");
  const menu = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const sentinel = useRef<HTMLLIElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const today = dayNumber(new Date());

  const focusTrigger = (id: string) =>
    setTimeout(() => document.getElementById(`${idPrefix}-more-${id}`)?.focus());

  useEffect(() => {
    if (!menuFor) return;
    menu.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !menu.current?.parentElement?.contains(event.target)) setMenuFor(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      const id = menuFor;
      setMenuFor(null);
      focusTrigger(id);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape, true);
    };
  }, [menuFor]);

  useEffect(() => {
    if (hiding) dialog.current?.showModal();
  }, [hiding]);

  useEffect(() => {
    const target = sentinel.current;
    if (!target || !hasMore) return;
    const observer = new IntersectionObserver((items) => {
      if (items.some((item) => item.isIntersecting)) loadMore();
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, [hasMore, loadMore]);

  const closeHide = () => {
    dialog.current?.close();
    setHiding(null);
    setHideError("");
    returnFocus.current?.focus();
  };
  const confirmHide = async () => {
    if (!hiding || hideBusy) return;
    setHideBusy(true);
    setHideError("");
    try {
      await onHide(hiding.id);
      dialog.current?.close();
      setHiding(null);
    } catch (reason) {
      setHideError(reason instanceof Error ? reason.message : "Không ẩn được cuộc.");
    } finally {
      setHideBusy(false);
    }
  };

  // Forks sit under the thread they came from; a tree files under the day of its newest activity.
  const roots = treeRoots;
  const grouped = GROUPS.map((label) => ({
    label, items: roots.filter((node) => groupOf(new Date(node.latest).toISOString(), today) === label),
  })).filter((group) => group.items.length);

  const renderNode = (node: ThreadNode, depth: number): ReactNode => {
    const thread = node.thread;
    const hasChildren = node.children.length > 0;
    const open = hasChildren && !closed.has(thread.id);
    return (
      <li key={thread.id} className="chat-thread-node">
        <div className={`chat-thread ${thread.id === activeId ? "chat-thread--active" : ""} ${depth > 0 ? "chat-thread--child" : ""}`}>
        {hasChildren ? (
          <button type="button" className="studio-icon-button chat-thread__twisty" aria-expanded={open}
            aria-controls={`${idPrefix}-children-${thread.id}`}
            aria-label={`${open ? "Thu gọn" : "Mở"} ${node.children.length} cuộc tách từ ${thread.title}`}
            onClick={() => setClosed(thread.id, open)}>
            <Icon name="chevron" size={14} />
          </button>
        ) : <span className="chat-thread__twisty-space" aria-hidden="true" />}
                {renaming === thread.id ? (
                  <RenameField thread={thread}
                    onSave={async (title) => { await onRename(thread.id, title); setRenaming(null); focusTrigger(thread.id); }}
                    onCancel={() => { setRenaming(null); focusTrigger(thread.id); }} />
                ) : (
                  <>
                    <a className="chat-thread__link" href={"/app/create/" + encodeURIComponent(thread.id)}
                      aria-current={thread.id === activeId ? "page" : undefined} title={thread.title}>
                      {thread.activeGenerationId && (
                        <span className="chat-thread__busy"><Icon name="sparkles" size={14} /><span className="sr-only">Đang tạo</span></span>
                      )}
                      <span className="chat-thread__title">{thread.title}</span>
                    </a>
                    <button type="button" id={`${idPrefix}-more-${thread.id}`} className="studio-icon-button chat-thread__more"
                      aria-label={`Tùy chọn cho cuộc ${thread.title}`} aria-haspopup="true" aria-expanded={menuFor === thread.id}
                      onClick={() => setMenuFor(menuFor === thread.id ? null : thread.id)}>
                      <Icon name="more" size={16} />
                    </button>
                    {menuFor === thread.id && (
                      <div ref={menu} className="chat-thread__menu">
                        <button type="button" onClick={() => { setMenuFor(null); setRenaming(thread.id); }}>
                          <Icon name="wand" size={14} />Đổi tên
                        </button>
                        <button type="button" onClick={() => {
                          returnFocus.current = document.getElementById(`${idPrefix}-more-${thread.id}`);
                          setMenuFor(null);
                          setHiding(thread);
                        }}>
                          <Icon name="eye-off" size={14} />Ẩn cuộc
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
        {hasChildren && open && (
          <ul id={`${idPrefix}-children-${thread.id}`} className={`chat-thread__children ${depth >= 3 ? "chat-thread__children--flat" : ""}`} aria-label={`Cuộc tách từ ${thread.title}`}>
            {node.children.map((child) => renderNode(child, depth + 1))}
          </ul>
        )}
      </li>);
  };

  return (
    <nav className="chat-threads" aria-label="Các cuộc tạo ảnh">
      <div className="chat-threads__top">
        <button type="button" className="studio-button studio-button--primary chat-threads__new" onClick={onNew}>
          <Icon name="sparkles" size={16} />Cuộc mới
        </button>
      </div>
      {error && <p className="chat-thread__error" role="alert">{error}</p>}
      {!loading && !error && threads.length === 0 && (
        <p className="chat-threads__empty">Chưa có cuộc nào. Gửi mô tả đầu tiên để bắt đầu.</p>
      )}
      {grouped.map((group) => (
        <section key={group.label} className="chat-threads__group" aria-labelledby={`${idPrefix}-group-${GROUPS.indexOf(group.label)}`}>
          <h2 id={`${idPrefix}-group-${GROUPS.indexOf(group.label)}`}>{group.label}</h2>
          <ul>
            {group.items.map((node) => renderNode(node, 0))}
          </ul>
        </section>
      ))}
      {hasMore && (
        <ul className="chat-threads__more"><li ref={sentinel}>
          <button type="button" className="studio-button studio-button--subtle" disabled={loading} onClick={loadMore}>
            {loading ? "Đang tải…" : "Tải thêm cuộc"}
          </button>
        </li></ul>
      )}
      {loading && !threads.length && <p className="chat-threads__empty" role="status">Đang tải danh sách cuộc…</p>}
      {footer && <div className="chat-threads__footer">{footer}</div>}
      {hiding && (
        <dialog ref={dialog} className="image-action-dialog chat-hide-dialog" aria-labelledby={`${idPrefix}-hide-title`} tabIndex={-1}
          onKeyDown={trapDialogFocus}
          onCancel={(event) => { event.preventDefault(); if (!hideBusy) closeHide(); }}>
          <h2 id={`${idPrefix}-hide-title`}>Ẩn cuộc này?</h2>
          <p className="image-action-dialog__title">{hiding.title}</p>
          <p>Cuộc sẽ không còn trong danh sách và không mở lại được. Ảnh và lịch sử tạo vẫn được giữ ở Thư viện và Lịch sử.</p>
          {hideError && <p role="alert">{hideError}</p>}
          <div className="image-action-dialog__actions">
            <button type="button" className="studio-button studio-button--subtle" autoFocus disabled={hideBusy} onClick={closeHide}>Hủy</button>
            <button type="button" className="studio-button studio-button--primary" disabled={hideBusy} onClick={() => { void confirmHide(); }}>
              {hideBusy ? "Đang ẩn…" : "Ẩn cuộc"}
            </button>
          </div>
        </dialog>
      )}
    </nav>
  );
}
