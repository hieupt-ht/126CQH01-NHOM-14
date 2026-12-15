import { useLanguage } from "../../services/language";
import { useEffect, useRef, useState } from "react";
import type { AspectRatio, ImageStyle } from "../../domain/generationOptions";
import DashboardLayout from "../../layouts/DashboardLayout";
import Icon from "../../components/ui/Icon";
import PromptEditor from "../../components/create/PromptEditor";
import ThreadSidebar from "../../components/create/ThreadSidebar";
import ThreadTimeline from "../../components/create/ThreadTimeline";
import MotionComposer, { type MotionSource } from "../../components/create/MotionComposer";
import PrivateImage from "../../components/library/PrivateImage";
import ReferenceArtwork from "../../components/dashboard/ReferenceArtwork";
import { localizedArtworks } from "../dashboard/dashboardData";
import type { VideoSummary } from "../../services/videos";
import { validatePrompt } from "../../domain/prompt";
import "./CreateImagePage.css";
import "../../components/create/ChatCreate.css";
import { restorePending, clearPending, type PendingGeneration } from "../../services/pendingGeneration";
import { api, ApiError, type UserProfile } from "../../services/api";
import { MAX_REFERENCE_IMAGES, referenceImageSha256, submitGeneration, validateReferenceImage } from "../../services/generationSubmission";
import { UI_PREVIEW } from "../../services/uiPreview";
import { useResource } from "../../services/resources";
import type { GenerationRecord, ImageRecord, Page, UsageRecord } from "../../services/resources";
import { forkThread, hideThread } from "../../services/threads";
import { useThreadList } from "../../hooks/useThreadList";
import { usePersistentFlag, usePersistentSet } from "../../hooks/usePersistentFlag";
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

export default function CreateImagePage({ threadId: initialThreadId }: { threadId: string | null }) {
  const { english, t } = useLanguage();
  const promptExamples = localizedArtworks(english).filter(({ id }) => ["mountains", "cat", "city"].includes(id));
  const profile = useResource<{ user: UserProfile }>("/auth/me");
  const [threadId, setThreadId] = useState(initialThreadId);
  const threads = useThreadList();
  const [pinned, setPinned] = usePersistentSet("flux.threads.pinned");
  const timeline = useThreadTimeline(threadId);
  const latestSaved = timeline.entries.filter((entry) => entry.status === "succeeded" && entry.imageId).at(-1);
  const recent = useResource<Page<ImageRecord>>(
    UI_PREVIEW ? null : "/images?limit=8",
    latestSaved?.completedAt ? Date.parse(latestSaved.completedAt) || 0 : 0,
  );
  const [prompt, setPrompt] = useState(() => new URLSearchParams(window.location.search).get("prompt") ?? "");
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>("auto");
  const [style, setStyle] = useState<ImageStyle>("none");
  const [promptError, setPromptError] = useState("");
  const [notice, setNotice] = useState("");
  const [referenceImage, setReferenceImage] = useState<File[]>([]);
  const [posting, setPosting] = useState(false);
  const [forkingId, setForkingId] = useState<string | null>(null);
  const [scrollToLatest, setScrollToLatest] = useState(0);
  const [motionSource, setMotionSource] = useState<MotionSource | null>(null);
  const [threadsHidden, setThreadsHidden] = usePersistentFlag("flux.threads.hidden", false);
  const [usageRefreshKey, setUsageRefreshKey] = useState(0);
  const usage = useResource<UsageRecord>("/usage/me", usageRefreshKey);
  const quota = usage.error ? null : usage.data;
  const quotaExhausted = !UI_PREVIEW && quota?.remainingToday === 0;
  const resetAt = quota?.resetAt ?? "";
  useEffect(() => {
    if (!quotaExhausted) return;
    const delay = Date.parse(resetAt) - Date.now();
    if (!Number.isFinite(delay) || delay <= 0) return;
    const timer = window.setTimeout(usage.reload, delay + 500);
    return () => window.clearTimeout(timer);
  }, [quotaExhausted, resetAt, usage.reload]);
  const resetLabel = Number.isFinite(Date.parse(resetAt)) ? new Intl.DateTimeFormat("vi-VN", {
    hour: "2-digit", minute: "2-digit", timeZone: "Asia/Ho_Chi_Minh",
  }).format(new Date(resetAt)) : "";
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
    if (posting || threadBusy || blocked || !profile.data || (quotaExhausted && !pending.current)) return;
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
        setScrollToLatest(value => value + 1);
      }
      threads.refresh();
      setUsageRefreshKey((value) => value + 1);
    } catch (reason) {
      if (reason instanceof ApiError && reason.code === "DAILY_LIMIT_REACHED") usage.reload();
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
  const hide = async (id: string) => {
    await hideThread(id);
    setPinned(id, false);
    threads.remove(id);
    if (id === threadId) window.location.assign("/app/create");
  };

  const sidebarProps = {
    threads: threads.threads, activeId: threadId, onNew: startNew, pinned, onPin: setPinned, onHide: hide,
    loadMore: threads.loadMore, hasMore: threads.hasMore, loading: threads.loading, error: threads.error,
  };
  // Rendered once per sidebar instance (desktop column, mobile drawer), so ids carry the prefix.
  const selectedThread = threads.threads.find((thread) => thread.id === threadId) ?? timeline.thread;
  const title = selectedThread ? (english ? selectedThread.titleEnglish ?? selectedThread.title : selectedThread.title) : t("Cuộc mới", "New conversation");
  const lockReason = posting ? "Đang gửi yêu cầu…"
    : threadBusy ? "Lần tạo trong cuộc này chưa xong. Bạn có thể gửi tiếp khi ảnh đã xong, hoặc tạo ở cuộc khác."
      : "";
  const hasCustomPrompt = Boolean(prompt.trim()) && !promptExamples.some((example) => example.prompt === prompt);

  const composer = (
    <div className="chat-create__composer">
      {timeline.error && timeline.thread && <p className="create-message create-message--error" role="alert"><Icon name="info" size={14} />{timeline.error}</p>}
      {timeline.pollError && <p className="create-message create-message--error" role="status"><Icon name="info" size={14} />{timeline.pollError}</p>}
      {notice && <p className="create-message" role="status"><Icon name="info" size={14} />{notice}</p>}
      {lockReason ? (
        <p className="chat-create__hint" role="status"><Icon name="history" size={14} />{lockReason}</p>
      ) : null}
      {motionSource ? (
        <MotionComposer source={motionSource} onExit={() => setMotionSource(null)} onCreated={addVideo} />
      ) : (
        <PromptEditor
          continuation={continues}
          aspectRatio={aspectRatio} onAspectRatio={setAspectRatio}
          state={posting ? "submitting" : threadBusy ? "processing" : "idle"}
          onGenerate={() => { void generate(); }}
          disabled={posting || threadBusy || blocked || !profile.data || (quotaExhausted && !pending.current)}
          submitHint={quotaExhausted && !pending.current ? "Hết lượt tạo ảnh." + (resetLabel ? " Đặt lại lúc " + resetLabel + " (giờ Việt Nam)." : "") : undefined}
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
  );

  return (
    <DashboardLayout search="" onSearch={() => undefined} favoritesOnly={false} onFavorites={() => undefined}
      activeItem="create" showSearch={false}>
      <div className={`chat-create ${threadsHidden ? "chat-create--threads-hidden" : ""}${UI_PREVIEW ? "" : " chat-create--with-recent"}`}>
        <aside id="chat-create-threads" className="chat-create__sidebar">
          <ThreadSidebar {...sidebarProps} idPrefix="thread-side" />
        </aside>
        <dialog ref={drawer} className="chat-create__drawer" aria-label="Danh sách cuộc tạo ảnh"
          onClick={(event) => { if (event.target === event.currentTarget) drawer.current?.close(); }}
          onClose={() => drawerButton.current?.focus()}>
          <div className="chat-create__drawer-head">
            <strong>{t("Cuộc trò chuyện", "Conversations")}</strong>
            <button type="button" className="studio-icon-button" aria-label={t("Đóng danh sách cuộc", "Close conversations")} onClick={() => drawer.current?.close()}>
              <Icon name="close" size={18} />
            </button>
          </div>
          <ThreadSidebar {...sidebarProps} idPrefix="thread-drawer" />
        </dialog>
        <section className="chat-create__main" aria-labelledby="create-page-title">
          <header className="chat-create__header">
            <button ref={drawerButton} type="button" className="studio-icon-button chat-create__drawer-toggle"
              aria-label={t("Mở danh sách cuộc", "Open conversations")} onClick={() => drawer.current?.showModal()}>
              <Icon name="menu" size={18} />
            </button>
            <button type="button" className="studio-icon-button chat-create__threads-toggle"
              aria-label={threadsHidden ? "Hiện danh sách cuộc" : "Ẩn danh sách cuộc"} aria-expanded={!threadsHidden}
              aria-controls="chat-create-threads" title={threadsHidden ? "Hiện danh sách cuộc" : "Ẩn danh sách cuộc"}
              onClick={() => setThreadsHidden(!threadsHidden)}>
              <Icon name="sidebar" size={18} />
            </button>
            <h1 id="create-page-title" title={title}>{title}</h1>
            {!UI_PREVIEW && <div className="chat-create__quota" role="status"
              data-level={quotaExhausted ? "empty" : quota && quota.remainingToday <= 3 ? "low" : undefined}
              title={resetLabel ? "Đặt lại lúc " + resetLabel + " (giờ Việt Nam)" : undefined}>
              <Icon name="bolt" size={16} />
              {quota ? <><span>{quotaExhausted ? t("Hết lượt hôm nay", "Daily limit reached") : t("Còn " + quota.remainingToday + " lượt", quota.remainingToday + " remaining")}</span>
                <small>{quota.acceptedToday}/{quota.grantedToday} {t("đã nhận", "used")}</small></>
                : <span>{usage.error ? t("Chưa tải được lượt", "Could not load quota") : t("Đang tải lượt…", "Loading quota…")}</span>}
            </div>}
            {UI_PREVIEW && <span className="create-demo-label"><Icon name="info" size={13} />Xem thử giao diện</span>}
          </header>
          {timeline.notFound ? (
            <div className="chat-state" role="status">
              <Icon name="info" size={20} />
              <h2>{t("Không tìm thấy cuộc tạo ảnh", "Conversation not found")}</h2>
              <p>{UI_PREVIEW ? "Chế độ xem thử không có dữ liệu cuộc." : "Cuộc không tồn tại, đã bị ẩn hoặc không thuộc tài khoản hiện tại."}</p>
              <a className="studio-button studio-button--subtle" href="/app/create">{t("Bắt đầu cuộc mới", "Start a new conversation")}</a>
            </div>
          ) : timeline.loading ? (
            <div className="chat-state" role="status"><span className="create-spinner chat-entry__spinner" aria-hidden="true" /><p>{t("Đang tải cuộc…", "Loading conversation…")}</p></div>
          ) : timeline.error && !timeline.thread ? (
            <div className="chat-state" role="alert">
              <Icon name="info" size={20} /><h2>{t("Không tải được cuộc", "Could not load conversation")}</h2><p>{timeline.error}</p>
              <button type="button" className="studio-button studio-button--subtle" onClick={timeline.reload}>{t("Thử lại", "Try again")}</button>
            </div>
          ) : threadId === null ? (
            <div className="chat-start">
              <div className="chat-start__editor">
                <h2>{t("Tạo ảnh từ mô tả", "Create an image from a prompt")}</h2>
                {legacyJobError && <p role="alert">{legacyJobError} <a className="create-side-link" href="/app/history">Mở lịch sử</a></p>}
                {composer}
              </div>
              <section className="chat-start__samples" aria-labelledby="chat-samples-title">
                <h2 id="chat-samples-title">{t("Prompt mẫu", "Example prompts")}</h2>
                <p>{hasCustomPrompt ? t("Xóa mô tả hiện tại để dùng mẫu.", "Clear your prompt to use an example.") : t("Ảnh minh họa", "Illustrations")}</p>
                <div className="chat-start__sample-list">
                  {promptExamples.map((example) => (
                    <button key={example.id} type="button" className="chat-start__sample"
                      disabled={Boolean(hasCustomPrompt || posting || pending.current || blocked || motionSource)}
                      onClick={() => {
                        setPrompt(example.prompt);
                        setPromptError("");
                        promptInput.current?.focus();
                      }}>
                      <div className="chat-start__sample-art" aria-hidden="true">
                        <ReferenceArtwork region={example.region} label="" />
                      </div>
                      <span><strong>{example.title}</strong><small>{example.category}</small></span>
                      <Icon name="arrow" size={16} />
                    </button>
                  ))}
                </div>
              </section>
            </div>
          ) : (
            <ThreadTimeline key={threadId ?? "new"} entries={timeline.entries} thread={timeline.thread}
              hasOlder={timeline.hasOlder} loadOlder={timeline.loadOlder} onFork={(id) => { void fork(id); }}
              forkingId={forkingId} composer={composer} scrollToLatest={scrollToLatest}
              onMotion={(imageId, sourcePrompt) => {
                setMotionSource({ imageId, prompt: sourcePrompt });
                setScrollToLatest(value => value + 1);
              }} seedImage={timeline.seedImage} seedDeleted={timeline.seedDeleted}
              empty={
                <div className="chat-state"><p>{t("Nhập mô tả để tạo ảnh đầu tiên trong cuộc này.", "Enter a prompt to create the first image in this conversation.")}</p></div>
              } />
          )}
        </section>
        {!UI_PREVIEW && (
          <aside className="chat-recent" aria-labelledby="chat-recent-title">
            <h2 id="chat-recent-title">{t("Ảnh gần đây", "Recent images")}</h2>
            {recent.error ? (
              <div className="chat-recent__status" role="status">
                <p>{t("Không tải được ảnh.", "Could not load images.")}</p>
                <button type="button" className="studio-button studio-button--subtle" onClick={recent.reload}>{t("Thử lại", "Try again")}</button>
              </div>
            ) : recent.data?.items.length ? (
              <ul className="chat-recent__list">
                {recent.data.items.map((image) => (
                  <li key={image.id}>
                    <PrivateImage className="chat-recent__thumb" src={image.contentUrl} title={(english ? image.titleEnglish ?? image.title : image.title) || "Ảnh đã tạo"}
                      href={"/app/images/" + encodeURIComponent(image.id)} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="chat-recent__status" role="status">{recent.loading ? t("Đang tải ảnh…", "Loading images…") : t("Chưa có ảnh đã lưu.", "No saved images yet.")}</p>
            )}
          </aside>
        )}
      </div>
    </DashboardLayout>
  );
}
