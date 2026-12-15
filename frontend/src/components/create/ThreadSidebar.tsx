import { useLanguage } from "../../services/language";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Icon from "../ui/Icon";
import { trapDialogFocus } from "../ui/dialogFocus";
import "../library/ImageActionDialog.css";
import type { ThreadRecord } from "../../services/threads";
import { usePersistentSet } from "../../hooks/usePersistentFlag";
import { ancestorIds, buildThreadTree, type ThreadNode } from "./threadTree";

const DAY_MS = 86_400_000;
const dayKey = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit",
});
const dayNumber = (date: Date) => Date.parse(dayKey.format(date) + "T00:00:00Z") / DAY_MS;
function measureTitle(row: HTMLElement) {
  const title = row.querySelector<HTMLElement>(".chat-thread__title");
  const text = title?.firstElementChild;
  if (!title || !text) return;
  const overflow = Math.max(0, text.scrollWidth - title.clientWidth);
  title.style.setProperty("--thread-title-shift", `${-overflow}px`);
  title.style.setProperty("--thread-title-duration", `${Math.max(0.5, overflow / 55)}s`);
}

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
  pinned: ReadonlySet<string>;
  onPin(id: string, pinned: boolean): void;
  onHide(id: string): Promise<void> | void;
  loadMore(): void;
  hasMore: boolean;
  loading: boolean;
  error?: string;
  /** Distinguishes element ids when the list is rendered twice (desktop column and mobile drawer). */
  idPrefix?: string;
};

export default function ThreadSidebar({
  threads, activeId, onNew, pinned, onPin, onHide, loadMore, hasMore, loading, error = "", idPrefix = "thread",
}: Props) {
  const { english, t } = useLanguage();
  const [closed, setClosed] = usePersistentSet("flux.threads.collapsed");
  const treeRoots = useMemo(() => buildThreadTree(threads, pinned), [threads, pinned]);
  // Opening a forked thread expands the groups above it once; the user can still close them later.
  const ancestorKey = ancestorIds(treeRoots, activeId).join(",");
  useEffect(() => {
    for (const id of ancestorKey ? ancestorKey.split(",") : []) setClosed(id, false);
  }, [ancestorKey, setClosed]);
  const [hiding, setHiding] = useState<ThreadRecord | null>(null);
  const [hideBusy, setHideBusy] = useState(false);
  const [hideError, setHideError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const sentinel = useRef<HTMLLIElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const today = dayNumber(new Date());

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
      setHideError(reason instanceof Error ? reason.message : "Không xóa được cuộc.");
    } finally {
      setHideBusy(false);
    }
  };

  // Forks sit under the thread they came from; a tree files under the day of its newest activity.
  const roots = treeRoots;
  const grouped = GROUPS.map((label) => ({
    label, items: roots.filter((node) => !pinned.has(node.thread.id) && groupOf(new Date(node.latest).toISOString(), today) === label),
  })).filter((group) => group.items.length);

  const renderNode = (node: ThreadNode, depth: number): ReactNode => {
    const thread = node.thread;
    const title = english ? thread.titleEnglish ?? thread.title : thread.title;
    const hasChildren = node.children.length > 0;
    const open = hasChildren && !closed.has(thread.id);
    return (
      <li key={thread.id} className="chat-thread-node">
        <div className={`chat-thread ${thread.id === activeId ? "chat-thread--active" : ""} ${depth > 0 ? "chat-thread--child" : ""}`}
          onPointerEnter={(event) => measureTitle(event.currentTarget)}
          onFocus={(event) => measureTitle(event.currentTarget)}>
          {hasChildren && (
            <button type="button" className="studio-icon-button chat-thread__twisty" aria-expanded={open}
              aria-controls={`${idPrefix}-children-${thread.id}`}
              aria-label={`${open ? "Thu gọn" : "Mở"} ${node.children.length} cuộc tách từ ${thread.title}`}
              onClick={() => setClosed(thread.id, open)}>
              <Icon name="chevron" size={14} />
            </button>
          )}
          <a className="chat-thread__link" href={"/app/create/" + encodeURIComponent(thread.id)}
            aria-current={thread.id === activeId ? "page" : undefined} title={title}>
            {thread.activeGenerationId && (
              <span className="chat-thread__busy"><Icon name="sparkles" size={14} /><span className="sr-only">Đang tạo</span></span>
            )}
            <span className="chat-thread__title"><span>{title}</span></span>
          </a>
          <div className="chat-thread__actions">
            <button type="button" id={`${idPrefix}-pin-${thread.id}`} className="studio-icon-button chat-thread__action"
              aria-label={t("Ghim cuộc", "Pin conversation") + ": " + title}
              aria-pressed={pinned.has(thread.id)}
              title={pinned.has(thread.id) ? t("Bỏ ghim", "Unpin") : t("Ghim cuộc", "Pin conversation")}
              onClick={(event) => {
                const button = event.currentTarget;
                const hadFocus = button === document.activeElement;
                onPin(thread.id, !pinned.has(thread.id));
                if (hadFocus) requestAnimationFrame(() => document.getElementById(button.id)?.focus({ preventScroll: true }));
              }}>
              <Icon name="pin" size={15} />
            </button>
            <button type="button" className="studio-icon-button chat-thread__action chat-thread__action--delete"
              aria-label={t("Xóa cuộc", "Delete conversation") + ": " + title}
              title={t("Xóa cuộc", "Delete conversation")}
              onClick={(event) => {
                returnFocus.current = event.currentTarget;
                setHiding(thread);
              }}>
              <Icon name="trash" size={15} />
            </button>
          </div>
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
        <h2 className="chat-threads__heading">{t("Cuộc trò chuyện", "Conversations")}</h2>
        <button type="button" className="studio-button studio-button--subtle chat-threads__new" onClick={onNew}
          aria-current={activeId === null ? "page" : undefined}>
          <Icon name="image-plus" size={18} />{t("Cuộc mới", "New conversation")}
        </button>
      </div>
      {error && <p className="chat-thread__error" role="alert">{error}</p>}
      {!loading && !error && threads.length === 0 && (
        <p className="chat-threads__empty">{t("Chưa có cuộc nào. Gửi mô tả đầu tiên để bắt đầu.", "No conversations yet. Submit a prompt to start.")}</p>
      )}
      {roots.some(({ thread }) => pinned.has(thread.id)) && (
        <section className="chat-threads__group" aria-labelledby={idPrefix + "-pinned"}>
          <h2 id={idPrefix + "-pinned"}>{t("Đã ghim", "Pinned")}</h2>
          <ul>{roots.filter(({ thread }) => pinned.has(thread.id)).map((node) => renderNode(node, 0))}</ul>
        </section>
      )}
      {grouped.map((group) => (
        <section key={group.label} className="chat-threads__group" aria-labelledby={`${idPrefix}-group-${GROUPS.indexOf(group.label)}`}>
          <h2 id={`${idPrefix}-group-${GROUPS.indexOf(group.label)}`}>{t(group.label, ["Today", "Yesterday", "Last 7 days", "Older"][GROUPS.indexOf(group.label)])}</h2>
          <ul>
            {group.items.map((node) => renderNode(node, 0))}
          </ul>
        </section>
      ))}
      {hasMore && (
        <ul className="chat-threads__more"><li ref={sentinel}>
          <button type="button" className="studio-button studio-button--subtle" disabled={loading} onClick={loadMore}>
            {loading ? t("Đang tải…", "Loading…") : t("Tải thêm cuộc", "Load more conversations")}
          </button>
        </li></ul>
      )}
      {loading && !threads.length && <p className="chat-threads__empty" role="status">Đang tải danh sách cuộc…</p>}
      {hiding && (
        <dialog ref={dialog} className="image-action-dialog chat-hide-dialog" aria-labelledby={`${idPrefix}-hide-title`} tabIndex={-1}
          onKeyDown={trapDialogFocus}
          onCancel={(event) => { event.preventDefault(); if (!hideBusy) closeHide(); }}>
          <h2 id={`${idPrefix}-hide-title`}>{t("Xóa cuộc trò chuyện?", "Delete this conversation?")}</h2>
          <p className="image-action-dialog__title">{english ? hiding.titleEnglish ?? hiding.title : hiding.title}</p>
          <p>{t("Cuộc sẽ không còn trong danh sách và không mở lại được. Ảnh và lịch sử tạo vẫn được giữ ở Thư viện và Lịch sử.", "This conversation will disappear from the list and can no longer be opened. Saved images and generation history will remain available.")}</p>
          {hideError && <p role="alert">{hideError}</p>}
          <div className="image-action-dialog__actions">
            <button type="button" className="studio-button studio-button--subtle" autoFocus disabled={hideBusy} onClick={closeHide}>{t("Hủy", "Cancel")}</button>
            <button type="button" className="studio-button studio-button--primary" disabled={hideBusy} onClick={() => { void confirmHide(); }}>
              {hideBusy ? t("Đang xóa…", "Deleting…") : t("Xóa cuộc", "Delete conversation")}
            </button>
          </div>
        </dialog>
      )}
    </nav>
  );
}
