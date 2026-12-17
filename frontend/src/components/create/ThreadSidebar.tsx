import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Icon from "../ui/Icon";
import { trapDialogFocus } from "../ui/dialogFocus";
import "../library/ImageActionDialog.css";
import { threadAsMarkdown, type ThreadRecord } from "../../services/threads";
import ThreadShareDialog from "./ThreadShareDialog";
import type { UserProfile } from "../../services/api";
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
const threadHref = (id: string) => "/app/create/" + encodeURIComponent(id);

/** Groups by calendar day in Vietnam time, whatever the browser time zone is. */
function groupOf(lastActivityAt: string, today: number) {
  const time = Date.parse(lastActivityAt);
  if (!Number.isFinite(time)) return GROUPS[3];
  const age = today - dayNumber(new Date(time));
  return age <= 0 ? GROUPS[0] : age === 1 ? GROUPS[1] : age <= 7 ? GROUPS[2] : GROUPS[3];
}

type Props = {
  ownerProfile?: UserProfile;
  threads: ThreadRecord[];
  activeId: string | null;
  onNew(): void;
  pinned: ReadonlySet<string>;
  onPin(id: string, pinned: boolean): void;
  onHide(id: string): Promise<void> | void;
  onRename(id: string, title: string): Promise<void>;
  loadMore(): void;
  hasMore: boolean;
  loading: boolean;
  error?: string;
  /** Distinguishes element ids when the list is rendered twice (desktop column and mobile drawer). */
  idPrefix?: string;
};

export default function ThreadSidebar({
  threads, activeId, onNew, pinned, onPin, onHide, onRename, loadMore, hasMore, loading, error = "", idPrefix = "thread", ownerProfile,
}: Props) {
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
  const renameMenu = useRef<HTMLDivElement>(null);
  const renameDialog = useRef<HTMLDialogElement>(null);
  const renameTarget = useRef<{ thread: ThreadRecord; trigger: HTMLElement } | null>(null);
  const [menuThreadId, setMenuThreadId] = useState<string | null>(null);
  const [copyExpanded, setCopyExpanded] = useState(false);
  const copyToggle = useRef<HTMLButtonElement>(null);
  const copyOptions = useRef<HTMLDivElement>(null);
  const focusCopyOption = useRef(false);
  const [sharing, setSharing] = useState<ThreadRecord | null>(null);
  const [shareToast, setShareToast] = useState("");
  const shareToastTimer = useRef<number | undefined>(undefined);
  const sidebar = useRef<HTMLElement>(null);
  const [linkNotice, setLinkNotice] = useState("");
  const openThreadLink = useRef<HTMLAnchorElement>(null);
  const [renaming, setRenaming] = useState<ThreadRecord | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [renameError, setRenameError] = useState("");
  const [renameBusy, setRenameBusy] = useState(false);
  const sentinel = useRef<HTMLLIElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const today = dayNumber(new Date());

  useEffect(() => () => window.clearTimeout(shareToastTimer.current), []);

  const closeShare = () => {
    setSharing(null);
    requestAnimationFrame(() => renameTarget.current?.trigger.focus({ preventScroll: true }));
  };

  const onShareSuccess = (message: string) => {
    closeShare();
    setShareToast(message);
    window.clearTimeout(shareToastTimer.current);
    shareToastTimer.current = window.setTimeout(() => setShareToast(""), 3000);
  };

  useEffect(() => {
    if (hiding) dialog.current?.showModal();
  }, [hiding]);

  useEffect(() => {
    if (renaming) renameDialog.current?.showModal();
  }, [renaming]);

  useLayoutEffect(() => {
    const menu = renameMenu.current;
    const options = copyOptions.current;
    if (!copyExpanded || !menu?.matches(":popover-open") || !options) return;

    const placeOptions = () => {
      menu.removeAttribute("data-copy-side");
      const { left, right, top } = menu.getBoundingClientRect();
      if (matchMedia("(hover: hover) and (pointer: fine)").matches) {
        menu.dataset.copySide = "right";
        const width = options.offsetWidth;
        if (right + width > window.innerWidth - 8) {
          if (left >= width + 8) menu.dataset.copySide = "left";
          else menu.removeAttribute("data-copy-side");
        }
      }
      if (menu.dataset.copySide) {
        options.style.removeProperty("--copy-menu-offset");
        const overflow = Math.max(0, options.getBoundingClientRect().bottom - window.innerHeight + 8);
        options.style.setProperty("--copy-menu-offset", `${-overflow}px`);
      } else {
        menu.style.top = `${Math.max(8, Math.min(top, window.innerHeight - menu.offsetHeight - 8))}px`;
        menu.style.left = `${Math.max(8, Math.min(left, window.innerWidth - menu.offsetWidth - 8))}px`;
      }
    };
    placeOptions();
    if (focusCopyOption.current) {
      focusCopyOption.current = false;
      options.querySelector("button")?.focus({ preventScroll: true });
    }
    window.addEventListener("resize", placeOptions);
    return () => {
      window.removeEventListener("resize", placeOptions);
      menu.removeAttribute("data-copy-side");
    };
  }, [copyExpanded]);

  const openCopyOptions = (moveFocus = false) => {
    if (moveFocus && copyExpanded) {
      copyOptions.current?.querySelector("button")?.focus({ preventScroll: true });
    } else {
      focusCopyOption.current = moveFocus;
      setCopyExpanded(true);
    }
  };

  const closeCopyOptions = (restoreFocus = false) => {
    focusCopyOption.current = false;
    setCopyExpanded(false);
    if (restoreFocus) copyToggle.current?.focus({ preventScroll: true });
  };

  const showRenameMenu = (thread: ThreadRecord, trigger: HTMLElement, x: number, y: number) => {
    const menu = renameMenu.current;
    if (!menu) return;
    renameTarget.current = { thread, trigger };
    setLinkNotice("");
    closeCopyOptions();
    setMenuThreadId(thread.id);
    menu.showPopover();
    menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - menu.offsetWidth - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - menu.offsetHeight - 8))}px`;
    menu.querySelector("button")?.focus();
  };

  const startRename = (thread: ThreadRecord, trigger: HTMLElement) => {
    renameTarget.current = { thread, trigger };
    setDraftTitle(thread.title);
    setRenameError("");
    setRenaming(thread);
  };

  const closeRename = () => {
    renameDialog.current?.close();
    setRenaming(null);
    renameTarget.current?.trigger.focus();
  };

  const runThreadAction = (action: "rename" | "pin") => {
    const target = renameTarget.current;
    if (!target) return;
    renameMenu.current?.hidePopover();
    if (action === "rename") {
      startRename(target.thread, target.trigger);
      return;
    }
    const pinButtonId = `${idPrefix}-pin-${target.thread.id}`;
    onPin(target.thread.id, !pinned.has(target.thread.id));
    requestAnimationFrame(() => document.getElementById(pinButtonId)?.focus({ preventScroll: true }));
  };

  const copyThread = async (format: "link" | "markdown") => {
    const target = renameTarget.current;
    if (!target) return;
    renameMenu.current?.hidePopover();
    target.trigger.focus({ preventScroll: true });
    try {
      if (format === "link") {
        await navigator.clipboard.writeText(new URL(threadHref(target.thread.id), window.location.origin).href);
        setLinkNotice("Đã sao chép liên kết riêng tư.");
      } else {
        setLinkNotice("Đang sao chép nội dung Markdown…");
        if (typeof ClipboardItem === "function" && navigator.clipboard?.write) {
          const markdown = threadAsMarkdown(target.thread).then((value) => new Blob([value], { type: "text/plain" }));
          await Promise.all([markdown, navigator.clipboard.write([new ClipboardItem({ "text/plain": markdown })])]);
        } else {
          await navigator.clipboard.writeText(await threadAsMarkdown(target.thread));
        }
        setLinkNotice("Đã sao chép tiêu đề và mô tả dạng Markdown.");
      }
    } catch {
      setLinkNotice(format === "link"
        ? "Không sao chép được. Bạn có thể sao chép địa chỉ trên thanh trình duyệt."
        : "Không sao chép được Markdown. Hãy kiểm tra quyền clipboard rồi thử lại.");
    }
  };

  const startShare = () => {
    const target = renameTarget.current;
    if (!target) return;
    renameMenu.current?.hidePopover();
    setSharing(target.thread);
  };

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
    const title = thread.title;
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
          <a className="chat-thread__link" href={threadHref(thread.id)}
            aria-current={thread.id === activeId ? "page" : undefined} title={title}
            onContextMenu={(event) => {
              const pointer = event.nativeEvent;
              if ((pointer instanceof PointerEvent && pointer.pointerType === "touch") ||
                  matchMedia("(hover: none) and (pointer: coarse)").matches) return;
              event.preventDefault();
              const link = event.currentTarget;
              const bounds = link.getBoundingClientRect();
              if (!event.clientX && !event.clientY) showRenameMenu(thread, link, bounds.left, bounds.bottom);
              else showRenameMenu(thread, link, event.clientX, event.clientY);
            }}
            onKeyDown={(event) => {
              if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
              event.preventDefault();
              const bounds = event.currentTarget.getBoundingClientRect();
              showRenameMenu(thread, event.currentTarget, bounds.left, bounds.bottom);
            }}>
            {thread.activeGenerationId && (
              <span className="chat-thread__busy"><Icon name="sparkles" size={14} /><span className="sr-only">Đang tạo</span></span>
            )}
            <span className="chat-thread__title"><span>{title}</span></span>
          </a>
          <div className="chat-thread__actions">
            <button type="button" id={`${idPrefix}-pin-${thread.id}`} className="studio-icon-button chat-thread__action"
              aria-label={"Ghim cuộc" + ": " + title}
              aria-pressed={pinned.has(thread.id)}
              title={pinned.has(thread.id) ? "Bỏ ghim" : "Ghim cuộc"}
              onClick={(event) => {
                const button = event.currentTarget;
                const hadFocus = button === document.activeElement;
                onPin(thread.id, !pinned.has(thread.id));
                if (hadFocus) requestAnimationFrame(() => document.getElementById(button.id)?.focus({ preventScroll: true }));
              }}>
              <Icon name="pin" size={15} />
            </button>
            <button type="button" className="studio-icon-button chat-thread__action chat-thread__action--delete"
              aria-label={"Xóa cuộc" + ": " + title}
              title="Xóa cuộc"
              onClick={(event) => {
                returnFocus.current = event.currentTarget;
                setHiding(thread);
              }}>
              <Icon name="trash" size={15} />
            </button>
            <button type="button" className="studio-icon-button chat-thread__action"
              aria-label={`Thao tác cuộc: ${title}`} title="Thao tác cuộc"
              onClick={(event) => {
                const trigger = event.currentTarget;
                const bounds = trigger.getBoundingClientRect();
                showRenameMenu(thread, trigger, bounds.left, bounds.bottom);
              }}>
              <Icon name="more" size={16} />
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
    <nav ref={sidebar} className="chat-threads" aria-label="Các cuộc tạo ảnh">
      <div className="chat-threads__top">
        <h2 className="chat-threads__heading">Cuộc trò chuyện</h2>
        <button type="button" className="studio-button studio-button--subtle chat-threads__new" onClick={onNew}
          aria-current={activeId === null ? "page" : undefined}>
          <Icon name="image-plus" size={18} />{"Cuộc mới"}
        </button>
        <div role="status">{linkNotice && <p className="chat-threads__empty">{linkNotice}</p>}</div>
      </div>
      {error && <p className="chat-thread__error" role="alert">{error}</p>}
      {!loading && !error && threads.length === 0 && (
        <p className="chat-threads__empty">Chưa có cuộc nào. Gửi mô tả đầu tiên để bắt đầu.</p>
      )}
      {roots.some(({ thread }) => pinned.has(thread.id)) && (
        <section className="chat-threads__group" aria-labelledby={idPrefix + "-pinned"}>
          <h2 id={idPrefix + "-pinned"}>Đã ghim</h2>
          <ul>{roots.filter(({ thread }) => pinned.has(thread.id)).map((node) => renderNode(node, 0))}</ul>
        </section>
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
      <div className="chat-thread__context" ref={renameMenu} popover="auto" aria-label="Thao tác cuộc trò chuyện"
        onToggle={(event) => { if (event.newState === "closed") closeCopyOptions(); }}
        onKeyDown={(event) => {
          if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing) return;
          const key = event.key.toLowerCase();
          if ((key === "escape" || key === "arrowleft") && copyExpanded) {
            event.preventDefault();
            closeCopyOptions(true);
            return;
          }
          if (key === "arrowright" && event.target === copyToggle.current) {
            event.preventDefault();
            openCopyOptions(true);
            return;
          }
          if (!["r", "p", "w", "c", "s"].includes(key) && !(copyExpanded && ["l", "m"].includes(key))) return;
          event.preventDefault();
          if (key === "w") openThreadLink.current?.click();
          else if (key === "c") {
            if (copyExpanded) closeCopyOptions(true);
            else openCopyOptions(true);
          }
          else if (key === "s") startShare();
          else if (key === "l" || key === "m") void copyThread(key === "l" ? "link" : "markdown");
          else runThreadAction(key === "r" ? "rename" : "pin");
        }}>
        <button type="button" className="studio-button studio-button--subtle" aria-keyshortcuts="R"
          onClick={() => runThreadAction("rename")}>
          <Icon name="pencil" size={16} /><span>Đổi tên</span><kbd aria-hidden="true">R</kbd>
        </button>
        <button type="button" className="studio-button studio-button--subtle" aria-keyshortcuts="P"
          onClick={() => runThreadAction("pin")}>
          <Icon name="pin" size={16} />
          <span>{menuThreadId && pinned.has(menuThreadId) ? "Bỏ ghim" : "Ghim cuộc"}</span><kbd aria-hidden="true">P</kbd>
        </button>
        <a ref={openThreadLink} className="studio-button studio-button--subtle" aria-keyshortcuts="W"
          href={menuThreadId ? threadHref(menuThreadId) : undefined} target="_blank" rel="noopener"
          onClick={() => {
            renameMenu.current?.hidePopover();
            renameTarget.current?.trigger.focus({ preventScroll: true });
          }}>
          <Icon name="external-link" size={16} /><span>Mở trong tab mới</span><kbd aria-hidden="true">W</kbd>
        </a>
        <button type="button" className="studio-button studio-button--subtle" aria-keyshortcuts="S" onClick={startShare}>
          <Icon name="share" size={16} /><span>Chia sẻ</span><kbd aria-hidden="true">S</kbd>
        </button>
        <div className="chat-thread__copy"
          onPointerLeave={(event) => {
            if (event.pointerType === "mouse" && !event.currentTarget.contains(document.activeElement)) closeCopyOptions();
          }}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget) && !event.currentTarget.matches(":hover")) closeCopyOptions();
          }}>
          <button ref={copyToggle} type="button" className="studio-button studio-button--subtle" aria-keyshortcuts="C ArrowRight"
            aria-expanded={copyExpanded} aria-controls={copyExpanded ? idPrefix + "-copy-options" : undefined}
            onPointerEnter={(event) => {
              if (event.pointerType === "mouse" && matchMedia("(hover: hover) and (pointer: fine)").matches) openCopyOptions();
            }}
            onClick={() => {
              if (copyExpanded && !matchMedia("(hover: hover) and (pointer: fine)").matches) closeCopyOptions();
              else openCopyOptions(true);
            }}>
            <Icon name="copy" size={16} /><span>Sao chép</span><Icon name="chevron-right" size={14} />
          </button>
          {copyExpanded && (
            <div className="chat-thread__copy-options" id={idPrefix + "-copy-options"} ref={copyOptions}>
              <button type="button" className="studio-button studio-button--subtle" aria-keyshortcuts="L" onClick={() => void copyThread("link")}>
                <Icon name="copy" size={16} /><span>Sao chép liên kết riêng tư</span><kbd aria-hidden="true">L</kbd>
              </button>
              <button type="button" className="studio-button studio-button--subtle" aria-keyshortcuts="M" onClick={() => void copyThread("markdown")}>
                <Icon name="copy" size={16} /><span>Sao chép dạng Markdown</span><kbd aria-hidden="true">M</kbd>
              </button>
            </div>
          )}
        </div>
      </div>
      {sharing && <ThreadShareDialog id={sharing.id} title={sharing.title} owner={ownerProfile}
        onClose={closeShare} onSuccess={onShareSuccess} />}
      {shareToast && createPortal(
        <div className="thread-share-toast" role="status">
          <Icon name="check" size={17} />{shareToast}
        </div>,
        sidebar.current?.closest("dialog[open]") ?? document.body,
      )}
      {renaming && (
        <dialog ref={renameDialog} className="image-action-dialog chat-hide-dialog" aria-labelledby={`${idPrefix}-rename-title`}
          onKeyDown={trapDialogFocus}
          onCancel={(event) => { event.preventDefault(); if (!renameBusy) closeRename(); }}>
          <form onSubmit={async (event) => {
            event.preventDefault();
            if (renameBusy) return;
            const title = draftTitle.trim();
            if (!title) { setRenameError("Nhập tên cuộc trò chuyện."); return; }
            if (title === renaming.title) { closeRename(); return; }
            setRenameBusy(true);
            setRenameError("");
            try {
              await onRename(renaming.id, title);
              closeRename();
            } catch (reason) {
              setRenameError(reason instanceof Error ? reason.message : "Không đổi được tên cuộc.");
            } finally { setRenameBusy(false); }
          }}>
            <h2 id={`${idPrefix}-rename-title`}>Đổi tên cuộc trò chuyện</h2>
            <label htmlFor={`${idPrefix}-rename-input`}>Tên mới</label>
            <input id={`${idPrefix}-rename-input`} autoFocus
              onFocus={(event) => event.currentTarget.select()} value={draftTitle} maxLength={120} readOnly={renameBusy}
              onChange={(event) => { setDraftTitle(event.target.value); setRenameError(""); }} />
            {renameError && <p role="alert">{renameError}</p>}
            <div className="image-action-dialog__actions">
              <button type="button" className="studio-button studio-button--subtle" disabled={renameBusy} onClick={closeRename}>Hủy</button>
              <button type="submit" className="studio-button studio-button--primary" disabled={renameBusy}>{renameBusy ? "Đang lưu…" : "Lưu tên"}</button>
            </div>
          </form>
        </dialog>
      )}
      {hiding && (
        <dialog ref={dialog} className="image-action-dialog chat-hide-dialog" aria-labelledby={`${idPrefix}-hide-title`} tabIndex={-1}
          onKeyDown={trapDialogFocus}
          onCancel={(event) => { event.preventDefault(); if (!hideBusy) closeHide(); }}>
          <h2 id={`${idPrefix}-hide-title`}>Xóa cuộc trò chuyện?</h2>
          <p className="image-action-dialog__title">{hiding.title}</p>
          <p>Cuộc sẽ không còn trong danh sách và không mở lại được. Ảnh và lịch sử tạo vẫn được giữ ở Thư viện và Lịch sử.</p>
          {hideError && <p role="alert">{hideError}</p>}
          <div className="image-action-dialog__actions">
            <button type="button" className="studio-button studio-button--subtle" autoFocus disabled={hideBusy} onClick={closeHide}>Hủy</button>
            <button type="button" className="studio-button studio-button--primary" disabled={hideBusy} onClick={() => { void confirmHide(); }}>
              {hideBusy ? "Đang xóa…" : "Xóa cuộc"}
            </button>
          </div>
        </dialog>
      )}
    </nav>
  );
}
