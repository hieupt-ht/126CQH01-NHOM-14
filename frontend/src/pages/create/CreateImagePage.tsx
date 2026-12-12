import { useEffect, useRef, useState } from "react";
import type { AspectRatio, ImageStyle } from "../../domain/generationOptions";
import DashboardLayout from "../../layouts/DashboardLayout";
import Icon from "../../components/ui/Icon";
import PromptEditor from "../../components/create/PromptEditor";
import ThreadSidebar from "../../components/create/ThreadSidebar";
import ThreadTimeline from "../../components/create/ThreadTimeline";
import ModelDialog from "../../components/model3d/ModelDialog";
import MotionComposer, { type MotionSource } from "../../components/create/MotionComposer";
import type { VideoSummary } from "../../services/videos";
import { validatePrompt } from "../../domain/prompt";
import "./CreateImagePage.css";
import "../../components/create/ChatCreate.css";
import { restorePending, clearPending, type PendingGeneration } from "../../services/pendingGeneration";
import { api, ApiError, type UserProfile } from "../../services/api";
import { MAX_REFERENCE_IMAGES, referenceImageSha256, submitGeneration, validateReferenceImage } from "../../services/generationSubmission";
import { UI_PREVIEW } from "../../services/uiPreview";
import { useResource } from "../../services/resources";
import type { GenerationRecord, StatsRecord, UsageRecord } from "../../services/resources";
import { forkThread, hideThread, renameThread } from "../../services/threads";
import { useThreadList } from "../../hooks/useThreadList";
import { usePersistentFlag } from "../../hooks/usePersistentFlag";
import { isUnfinished, useThreadTimeline } from "../../hooks/useThreadTimeline";

/** With a continuation image the server takes it as the first reference, leaving three slots. */
const MAX_ATTACHMENTS_WHEN_CONTINUING = MAX_REFERENCE_IMAGES - 1;
const DEFAULT_API_MESSAGE = "Không thể xử lý yêu cầu.";
const submitErrorFallback: Record<string, string> = {
  THREAD_BUSY: "Lần tạo trước trong cuộc này chưa xong. Hãy chờ xong rồi gửi tiếp.",
  TOO_MANY_ACTIVE_GENERATIONS: "Bạn đang có 3 lần tạo chưa xong. Hãy chờ một lần xong rồi gửi lại.",
  GENERATION_IN_PROGRESS: "Bạn đang gửi quá nhanh. Chờ vài giây rồi thử lại.",
  CONTINUATION_IMAGE_UNAVAILABLE: "Chưa đọc được ảnh trước để sửa tiếp. Hãy thử lại, hoặc mở cuộc mới.",
};

function submitErrorMessage(reason: unknown) {
  if (reason instanceof ApiError) {
    const fallback = submitErrorFallback[reason.code];
    if (fallback) return reason.message && reason.message !== DEFAULT_API_MESSAGE ? reason.message : fallback;
  }
  return reason instanceof Error ? reason.message : "Không gửi được yêu cầu.";
}

function UsageCard({ usage, error, loading, idPrefix }: { usage: UsageRecord | null; error: string; loading: boolean; idPrefix: string }) {
  const available = !UI_PREVIEW && !loading && !error && usage !== null;
  const reset = available && Number.isFinite(Date.parse(usage.resetAt))
    ? new Intl.DateTimeFormat("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit", timeZone: "Asia/Ho_Chi_Minh" }).format(new Date(usage.resetAt)) : null;
  return (
    <section className="chat-side-card" aria-labelledby={`${idPrefix}-usage-title`}>
      <h2 id={`${idPrefix}-usage-title`}><Icon name="sparkles" size={15} />Lượt tạo hôm nay</h2>
      <dl className="usage-card__metrics">
        <div><dt>Đã nhận</dt><dd>{available ? `${usage.acceptedToday} / ${usage.grantedToday}` : loading ? "Đang tải…" : "Không khả dụng"}</dd></div>
        <div><dt>Còn có thể dùng</dt><dd>{available ? usage.remainingToday : "—"}</dd></div>
      </dl>
      {available && usage.grantedToday > 0 && <progress className="usage-card__progress" max={usage.grantedToday} value={Math.min(usage.acceptedToday, usage.grantedToday)} aria-label="Tỷ lệ lượt đã nhận trong hạn mức cá nhân" />}
      <p className="create-side-note">{reset ? `Đặt lại ${reset} (giờ Việt Nam).` : "Chưa có thời điểm đặt lại."} Lượt đã nhận khác số ảnh thành công.</p>
      {error && <p className="create-side-note" role="alert">{error}</p>}
      {available && !usage.configured && <p className="create-side-note">Dịch vụ tạo ảnh chưa được bật.</p>}
      {available && usage.remainingToday === 0 && <p className="create-side-note" role="status">Hiện không còn lượt khả dụng.</p>}
    </section>
  );
}

function StorageCard({ stats, loading, error, idPrefix }: { stats: StatsRecord | null; loading: boolean; error: string; idPrefix: string }) {
  const available = !UI_PREVIEW && !loading && !error && stats !== null;
  const bytes = available ? stats.totals.bytes : 0;
  const size = bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(2)} GB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return (
    <section className="chat-side-card" aria-labelledby={`${idPrefix}-storage-title`}>
      <h2 id={`${idPrefix}-storage-title`}><Icon name="image" size={15} />Ảnh đang lưu</h2>
      <dl className="usage-card__metrics">
        <div><dt>Số ảnh</dt><dd>{available ? stats.totals.savedImages : "—"}</dd></div>
        <div><dt>Dung lượng</dt><dd>{available ? size : loading ? "Đang tải…" : "Không khả dụng"}</dd></div>
      </dl>
      {error && <p className="create-side-note" role="alert">{error}</p>}
      <p className="create-side-note">Dung lượng ảnh trong thư viện, không phải quota lưu trữ. <a className="create-side-link" href="/app/library">Xem thư viện</a></p>
    </section>
  );
}

export default function CreateImagePage({ threadId: initialThreadId }: { threadId: string | null }) {
  const profile = useResource<{ user: UserProfile }>("/auth/me");
  const [threadId, setThreadId] = useState(initialThreadId);
  const threads = useThreadList();
  const timeline = useThreadTimeline(threadId);
  const [prompt, setPrompt] = useState(() => new URLSearchParams(window.location.search).get("prompt") ?? "");
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>("auto");
  const [style, setStyle] = useState<ImageStyle>("none");
  const [promptError, setPromptError] = useState("");
  const [notice, setNotice] = useState("");
  const [referenceImage, setReferenceImage] = useState<File[]>([]);
  const [posting, setPosting] = useState(false);
  const [forkingId, setForkingId] = useState<string | null>(null);
  const [motionSource, setMotionSource] = useState<MotionSource | null>(null);
  const [modelImageId, setModelImageId] = useState<string | null>(null);
  const [threadsHidden, setThreadsHidden] = usePersistentFlag("flux.threads.hidden", false);
  const [usageRefreshKey, setUsageRefreshKey] = useState(0);
  const usage = useResource<UsageRecord>("/usage/me", usageRefreshKey);
  const stats = useResource<StatsRecord>("/stats/me", usageRefreshKey);
  const promptInput = useRef<HTMLTextAreaElement>(null);
  const pending = useRef<PendingGeneration | null>(null);
  const drawer = useRef<HTMLDialogElement>(null);
  const drawerButton = useRef<HTMLButtonElement>(null);
  const [legacyJobId] = useState(() => (initialThreadId ? "" : new URLSearchParams(window.location.search).get("job") ?? ""));
  const [legacyJobError, setLegacyJobError] = useState("");

  // Older links (`/app/create?job=<id>`) open the job's thread; a read only, never a submit.
  useEffect(() => {
    if (!legacyJobId || UI_PREVIEW) return;
    if (!/^[a-f0-9]{24}$/i.test(legacyJobId)) { setLegacyJobError("Mã yêu cầu không hợp lệ."); return; }
    let cancelled = false;
    api<GenerationRecord>("/generations/" + encodeURIComponent(legacyJobId))
      .then((job) => {
        if (cancelled) return;
        if (job.threadId) window.location.replace("/app/create/" + encodeURIComponent(job.threadId));
        else setLegacyJobError("Yêu cầu này không thuộc cuộc nào đang hiện. Xem kết quả trong Lịch sử.");
      })
      .catch(() => { if (!cancelled) setLegacyJobError("Không tìm thấy yêu cầu tạo ảnh trong tài khoản hiện tại."); });
    return () => { cancelled = true; };
  }, [legacyJobId]);

  useEffect(() => {
    if (UI_PREVIEW) {
      pending.current = null;
      try { clearPending("ui-preview", null); } catch { /* Preview works without sessionStorage. */ }
      return;
    }
    if (!profile.data) return;
    try {
      const saved = restorePending(profile.data.user.id, threadId);
      pending.current = saved;
      if (saved) {
        setPrompt(saved.prompt);
        setAspectRatio(saved.aspectRatio ?? "auto");
        setStyle(saved.style ?? "none");
        setPromptError(saved.referenceImageSha256?.length
          ? "Có yêu cầu ảnh tham chiếu chưa xác định. Nhấn Tạo ảnh để kiểm tra cùng mã; nếu chưa được nhận, hãy đính kèm lại đúng ảnh."
          : "Có yêu cầu chưa xác định sau lần gửi trước. Nhấn Tạo ảnh để kiểm tra cùng mã; không tạo mã mới.");
      }
    } catch {
      setPromptError("Trình duyệt không cho lưu trạng thái gửi. Hãy cho phép session storage trước khi tạo ảnh.");
    }
  }, [profile.data, threadId]);

  // The thread drawer exists only below 768px; never leave a hidden modal open after a resize.
  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 768px)");
    const close = () => { if (desktop.matches) drawer.current?.close(); };
    desktop.addEventListener("change", close);
    return () => desktop.removeEventListener("change", close);
  }, []);

  // When a job in this thread finishes: reload the FIRST page of threads (ordering moved) and quota.
  const unfinishedKey = timeline.entries.filter(isUnfinished).map((job) => job.id).join(",");
  const previousUnfinished = useRef(unfinishedKey);
  useEffect(() => {
    const before = previousUnfinished.current.split(",").filter(Boolean);
    const now = new Set(unfinishedKey.split(",").filter(Boolean));
    previousUnfinished.current = unfinishedKey;
    if (before.some((id) => !now.has(id))) {
      threads.refresh();
      setUsageRefreshKey((value) => value + 1);
    }
  }, [unfinishedKey, threads.refresh]);

  const threadBusy = unfinishedKey !== "";
  const blocked = timeline.notFound || Boolean(threadId && (timeline.loading || timeline.error && !timeline.thread));
  const continues = !timeline.notFound && (Boolean(timeline.thread?.coverImageUrl) ||
    timeline.entries.some((job) => job.status === "succeeded" && job.imageId && !job.imageDeleted) ||
    Boolean(timeline.thread?.seedImageId && timeline.seedImage && !timeline.seedDeleted));
  const maxImages = continues ? MAX_ATTACHMENTS_WHEN_CONTINUING : MAX_REFERENCE_IMAGES;
  const referenceRecovery = Boolean(pending.current?.referenceImageSha256?.length && !referenceImage.length);
  const canAttachImage = !posting && !threadBusy && !blocked && (!pending.current || referenceRecovery);

  const attachImage = async (files: File[]) => {
    const combined = [...referenceImage];
    for (const file of files) {
      const validationError = validateReferenceImage(file);
      if (validationError) { setPromptError(validationError); return; }
      if (!combined.some(existing => existing.name === file.name && existing.size === file.size && existing.lastModified === file.lastModified)) combined.push(file);
    }
    if (combined.length > maxImages) {
      setPromptError(continues
        ? `Cuộc này sửa tiếp từ ảnh gần nhất nên chỉ đính kèm thêm tối đa ${maxImages} ảnh.`
        : `Chỉ có thể đính kèm tối đa ${maxImages} ảnh.`);
      return;
    }
    try {
      if (pending.current?.referenceImageSha256?.length) {
        const hashes = await Promise.all(combined.map(referenceImageSha256));
        if (JSON.stringify(hashes) !== JSON.stringify(pending.current.referenceImageSha256)) {
          setPromptError("Bộ ảnh này khác yêu cầu đang khôi phục. Hãy chọn đúng các ảnh đã gửi, theo cùng thứ tự.");
          return;
        }
      }
      setReferenceImage(combined);
      setPromptError("");
    } catch {
      setPromptError("Không thể đọc ảnh tham chiếu trong trình duyệt.");
    }
  };

  const generate = async () => {
    if (posting || threadBusy || blocked || !profile.data) return;
    const error = validatePrompt(prompt);
    if (error && !pending.current) {
      setPromptError(error);
      promptInput.current?.focus();
      return;
    }
    if (UI_PREVIEW) {
      // No idempotency key, browser pending request or API call in UI preview.
      setPromptError("");
      setNotice("Chế độ xem thử: chức năng tạo ảnh chưa được kết nối, không có yêu cầu nào được gửi.");
      return;
    }
    setPosting(true);
    setPromptError("");
    setNotice("");
    try {
      const job = await submitGeneration({
        userId: profile.data.user.id,
        prompt,
        aspectRatio,
        style,
        referenceImage,
        threadId,
        pending: pending.current,
        onPendingChange: (value) => { pending.current = value; },
      });
      pending.current = null;
      setPrompt("");
      setReferenceImage([]);
      const url = new URL(window.location.href);
      url.searchParams.delete("prompt");
      if (threadId === null && job.threadId) {
        // The new thread now exists: move to its URL without a reload.
        window.history.replaceState(null, "", "/app/create/" + encodeURIComponent(job.threadId));
        setThreadId(job.threadId);
      } else {
        window.history.replaceState(null, "", url.pathname + url.search);
        timeline.append(job);
      }
      threads.refresh();
      setUsageRefreshKey((value) => value + 1);
    } catch (reason) {
      if (reason instanceof ApiError && reason.code === "THREAD_BUSY" && threadId) {
        // A job is running in this thread (possibly this very request): show it and lock the composer.
        timeline.reload();
        threads.refresh();
      }
      setPromptError(submitErrorMessage(reason) +
        (pending.current ? " Nhấn lại để kiểm tra cùng yêu cầu, không tạo mã mới." : ""));
    } finally {
      setPosting(false);
    }
  };

  // Motion mode belongs to an image of the open thread; switching threads leaves it.
  useEffect(() => { setMotionSource(null); }, [threadId]);
  /** Shows the new video under its source image at once, then returns to image mode. */
  const addVideo = (video: VideoSummary) => {
    const entry = timeline.entries.find((item) => item.imageId === video.imageId);
    if (entry) timeline.replace({ ...entry, videos: [...(entry.videos ?? []), video] });
    setMotionSource(null);
  };
  const fork = async (generationId: string) => {
    if (!threadId || forkingId) return;
    setForkingId(generationId);
    setNotice("");
    try {
      const created = await forkThread(threadId, generationId);
      window.location.assign("/app/create/" + encodeURIComponent(created.id));
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : "Không tách được cuộc.");
      setForkingId(null);
    }
  };

  const startNew = () => {
    drawer.current?.close();
    if (threadId === null) requestAnimationFrame(() => promptInput.current?.focus());
    else window.location.assign("/app/create");
  };
  const rename = async (id: string, title: string) => {
    threads.upsert(await renameThread(id, title));
  };
  const hide = async (id: string) => {
    await hideThread(id);
    threads.remove(id);
    if (id === threadId) window.location.assign("/app/create");
  };

  const sidebarProps = {
    threads: threads.threads, activeId: threadId, onNew: startNew, onRename: rename, onHide: hide,
    loadMore: threads.loadMore, hasMore: threads.hasMore, loading: threads.loading, error: threads.error,
  };
  // Rendered once per sidebar instance (desktop column, mobile drawer), so ids carry the prefix.
  const sidebarFooter = (idPrefix: string) => <>
    <UsageCard usage={usage.data} error={usage.error} loading={usage.loading} idPrefix={idPrefix} />
    <StorageCard stats={stats.data} loading={stats.loading} error={stats.error} idPrefix={idPrefix} />
  </>;
  const title = threads.threads.find((thread) => thread.id === threadId)?.title ?? timeline.thread?.title ?? "Cuộc mới";
  const lockReason = posting ? "Đang gửi yêu cầu…"
    : threadBusy ? "Lần tạo trong cuộc này chưa xong. Bạn có thể gửi tiếp khi ảnh đã xong, hoặc tạo ở cuộc khác."
      : "";

  return (
    <DashboardLayout search="" onSearch={() => undefined} favoritesOnly={false} onFavorites={() => undefined}
      onCompose={() => promptInput.current?.focus()} activeItem="create" showSearch={false}>
      <div className={`chat-create ${threadsHidden ? "chat-create--threads-hidden" : ""}`}>
        <aside id="chat-create-threads" className="chat-create__sidebar">
          <ThreadSidebar {...sidebarProps} idPrefix="thread-side" footer={sidebarFooter("thread-side")} />
        </aside>
        <dialog ref={drawer} className="chat-create__drawer" aria-label="Danh sách cuộc tạo ảnh"
          onClick={(event) => { if (event.target === event.currentTarget) drawer.current?.close(); }}
          onClose={() => drawerButton.current?.focus()}>
          <div className="chat-create__drawer-head">
            <strong>Các cuộc tạo ảnh</strong>
            <button type="button" className="studio-icon-button" aria-label="Đóng danh sách cuộc" onClick={() => drawer.current?.close()}>
              <Icon name="close" size={18} />
            </button>
          </div>
          <ThreadSidebar {...sidebarProps} idPrefix="thread-drawer" footer={sidebarFooter("thread-drawer")} />
        </dialog>
        <section className="chat-create__main" aria-labelledby="create-page-title">
          <header className="chat-create__header">
            <button ref={drawerButton} type="button" className="studio-icon-button chat-create__drawer-toggle"
              aria-label="Mở danh sách cuộc" onClick={() => drawer.current?.showModal()}>
              <Icon name="menu" size={18} />
            </button>
            <button type="button" className="studio-icon-button chat-create__threads-toggle"
              aria-label={threadsHidden ? "Hiện danh sách cuộc" : "Ẩn danh sách cuộc"} aria-expanded={!threadsHidden}
              aria-controls="chat-create-threads" title={threadsHidden ? "Hiện danh sách cuộc" : "Ẩn danh sách cuộc"}
              onClick={() => setThreadsHidden(!threadsHidden)}>
              <Icon name="sidebar" size={18} />
            </button>
            <h1 id="create-page-title" title={title}>{title}</h1>
            {UI_PREVIEW && <span className="create-demo-label"><Icon name="info" size={13} />Xem thử giao diện</span>}
          </header>
          {timeline.notFound ? (
            <div className="chat-state" role="status">
              <Icon name="info" size={20} />
              <h2>Không tìm thấy cuộc tạo ảnh</h2>
              <p>{UI_PREVIEW ? "Chế độ xem thử không có dữ liệu cuộc." : "Cuộc không tồn tại, đã bị ẩn hoặc không thuộc tài khoản hiện tại."}</p>
              <a className="studio-button studio-button--subtle" href="/app/create">Bắt đầu cuộc mới</a>
            </div>
          ) : timeline.loading ? (
            <div className="chat-state" role="status"><span className="create-spinner chat-entry__spinner" aria-hidden="true" /><p>Đang tải cuộc…</p></div>
          ) : timeline.error && !timeline.thread ? (
            <div className="chat-state" role="alert">
              <Icon name="info" size={20} /><h2>Không tải được cuộc</h2><p>{timeline.error}</p>
              <button type="button" className="studio-button studio-button--subtle" onClick={timeline.reload}>Thử lại</button>
            </div>
          ) : (
            <ThreadTimeline key={threadId ?? "new"} entries={timeline.entries} thread={timeline.thread}
              hasOlder={timeline.hasOlder} loadOlder={timeline.loadOlder} onFork={(id) => { void fork(id); }}
              forkingId={forkingId} onMotion={(imageId, sourcePrompt) => setMotionSource({ imageId, prompt: sourcePrompt })} onModel={setModelImageId} seedImage={timeline.seedImage} seedDeleted={timeline.seedDeleted}
              empty={
                <div className="chat-state">
                  <Icon name="wand" size={20} />
                  <h2>Bắt đầu một cuộc mới</h2>
                  <p>Mô tả hình ảnh bạn muốn tạo. Mỗi lần gửi sau trong cuộc sẽ sửa tiếp từ ảnh gần nhất.</p>
                  {legacyJobError && <p role="alert">{legacyJobError} <a className="create-side-link" href="/app/history">Mở lịch sử</a></p>}
                  {UI_PREVIEW && <p className="create-demo-label">Xem thử giao diện: không có dữ liệu thật, không gọi dịch vụ tạo ảnh.</p>}
                </div>
              } />
          )}
          <div className="chat-create__composer">
            {timeline.error && timeline.thread && <p className="create-message create-message--error" role="alert"><Icon name="info" size={14} />{timeline.error}</p>}
            {timeline.pollError && <p className="create-message create-message--error" role="status"><Icon name="info" size={14} />{timeline.pollError}</p>}
            {notice && <p className="create-message" role="status"><Icon name="info" size={14} />{notice}</p>}
            {lockReason ? (
              <p className="chat-create__hint" role="status"><Icon name="history" size={14} />{lockReason}</p>
            ) : continues && !motionSource && (
              <p className="chat-create__hint"><Icon name="wand" size={14} />Lần tạo tiếp theo sẽ sửa từ ảnh gần nhất.</p>
            )}
            {motionSource ? (
              <MotionComposer source={motionSource} onExit={() => setMotionSource(null)} onCreated={addVideo} />
            ) : (
            <PromptEditor
              aspectRatio={aspectRatio} onAspectRatio={setAspectRatio}
              state={posting ? "submitting" : threadBusy ? "processing" : "idle"}
              onGenerate={() => { void generate(); }}
              disabled={posting || threadBusy || blocked || !profile.data}
              style={style} onStyle={setStyle}
              prompt={prompt}
              onPrompt={(value) => { setPrompt(value); setPromptError(""); }}
              inputRef={promptInput}
              error={promptError}
              locked={posting || threadBusy || blocked || Boolean(pending.current)}
              referenceImage={referenceImage}
              onAttachImage={(files) => { void attachImage(files); }}
              onRemoveImage={(index) => setReferenceImage(current => current.filter((_, itemIndex) => itemIndex !== index))}
              canAttachImage={canAttachImage}
              referenceRecovery={referenceRecovery}
              maxImages={maxImages}
            />
            )}
          </div>
        </section>
      </div>
      {modelImageId && <ModelDialog imageId={modelImageId} onClose={() => setModelImageId(null)} />}
    </DashboardLayout>
  );
}
