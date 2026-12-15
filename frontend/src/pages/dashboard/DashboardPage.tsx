import { useLanguage } from "../../services/language";
import { useEffect, useRef, useState } from "react";
import { type AspectRatio, type ImageStyle } from "../../domain/generationOptions";
import DashboardLayout from "../../layouts/DashboardLayout";
import DashboardSearchResults from "../../components/dashboard/DashboardSearchResults";
import ArtworkMotion from "../../components/ui/ArtworkMotion";
import AnimatedWelcomeArtwork from "../../components/dashboard/AnimatedWelcomeArtwork";
import PromptEditor from "../../components/create/PromptEditor";
import { englishStatusLabels, modelLabel, statusLabels } from "../../components/create/TimelineEntry";
import CreationGallery from "../../components/dashboard/CreationGallery";
import ReferenceArtwork from "../../components/dashboard/ReferenceArtwork";
import Icon from "../../components/ui/Icon";
import { localizedArtworks, type DemoArtwork } from "./dashboardData";
import { UI_PREVIEW } from "../../services/uiPreview";
import { restorePending, type PendingGeneration } from "../../services/pendingGeneration";
import type { UserProfile } from "../../services/api";
import { MAX_REFERENCE_IMAGES, referenceImageSha256, submitGeneration, validateReferenceImage } from "../../services/generationSubmission";
import { validatePrompt } from "../../domain/prompt";
import "./DashboardPage.css";
import {
  useResource,
  type ImageRecord,
  type Page,
  type StatsRecord,
  type UsageRecord,
  type GenerationRecord,
} from "../../services/resources";


const numberFormat = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 1 });
const dateFormat = new Intl.DateTimeFormat("vi-VN", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Ho_Chi_Minh" });
const durationLabel = (ms: number | null | undefined) => ms == null ? "—" : numberFormat.format(ms / 1000) + " giây";

function RecentImage({ image, duration }: { image: ImageRecord; duration?: number | null }) {
  const { english } = useLanguage();
  const [broken, setBroken] = useState(false);
  const href = "/app/images/" + encodeURIComponent(image.id);
  return <article className="dashboard-recent-image">
    <a href={href} aria-label={"Xem ảnh: " + image.title}>
      {broken ? <div className="dashboard-thumb-error"><Icon name="image" size={24} /><span>Không tải được ảnh</span></div> :
        <img className="dashboard-live-thumb" src={image.contentUrl} alt={english ? image.titleEnglish ?? image.title : image.title} loading="lazy" onError={() => setBroken(true)} />}
    </a>
    <div className="dashboard-recent-image__caption">
      <a className="dashboard-truncate" href={href} title={english ? image.titleEnglish ?? image.title : image.title}>{english ? image.titleEnglish ?? image.title : image.title}</a>
      <p className="dashboard-metadata">
        {image.model && <span>{modelLabel(image.model)}</span>}
        <span>{image.width} × {image.height}</span>
        {duration != null && <span>{durationLabel(duration)}</span>}
      </p>
    </div>
  </article>;
}

export default function DashboardPage() {
  const { english, t } = useLanguage();
  const demoArtworks = localizedArtworks(english);
  const recent = useResource<Page<ImageRecord>>("/images?limit=4");
  const stats = useResource<StatsRecord>("/stats/me");
  const usage = useResource<UsageRecord>(UI_PREVIEW ? null : "/usage/me");
  const [backendHealthy, setBackendHealthy] = useState<boolean | null>(null);
  useEffect(() => {
    if (UI_PREVIEW) return;
    const controller = new AbortController();
    void fetch("/api/health", { cache: "no-store", signal: controller.signal })
      .then(async (response) => response.ok && (await response.json()).status === "ok")
      .then(ok => { if (!controller.signal.aborted) setBackendHealthy(ok); })
      .catch(() => { if (!controller.signal.aborted) setBackendHealthy(false); });
    return () => controller.abort();
  }, []);
  const history = useResource<Page<GenerationRecord>>("/generations?limit=5");
  const recentDurations = new Map(history.data?.items.map(job => [job.id, job.durationMs]));
  const profile = useResource<{ user: UserProfile }>("/auth/me");
  const hasActiveJobs = history.data?.items.some(job => ["queued", "processing", "saving"].includes(job.status));
  useEffect(() => {
    if (!hasActiveJobs || history.loading || history.error) return;
    const timer = window.setTimeout(history.reload, 5000);
    return () => window.clearTimeout(timer);
  }, [history.data, history.error, history.loading, history.reload, hasActiveJobs]);
  const [prompt, setPrompt] = useState("");
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>("auto");
  const [style, setStyle] = useState<ImageStyle>("none");
  const [referenceImage, setReferenceImage] = useState<File[]>([]);
  const [posting, setPosting] = useState(false);
  const [pendingRequest, setPendingRequest] = useState<PendingGeneration | null>(null);
  const [search, setSearch] = useState("");
  const [favorites, setFavorites] = useState<string[]>([]);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [promptToast, setPromptToast] = useState<{ previous: string } | null>(null);
  const [notice, setNotice] = useState("");
  const [noticeIsError, setNoticeIsError] = useState(false);
  const [selectedArtwork, setSelected] = useState<DemoArtwork | null>(null);
  const selected = selectedArtwork ? demoArtworks.find(({ id }) => id === selectedArtwork.id) ?? selectedArtwork : null;
  const [copyNotice, setCopyNotice] = useState("");
  const promptInput = useRef<HTMLTextAreaElement>(null);
  const pendingRef = useRef<PendingGeneration | null>(null);
  const restoredPendingUser = useRef("");
  const artworkDialog = useRef<HTMLDialogElement>(null);
  const welcomeDialog = useRef<HTMLDialogElement>(null);
  const [welcomeOpen, setWelcomeOpen] = useState(false);
  const referenceRecovery = Boolean(pendingRequest?.referenceImageSha256?.length && !referenceImage.length);
  const canAttachImage = !posting && (!pendingRequest || referenceRecovery);
  const locked = posting || Boolean(pendingRequest);

  useEffect(() => {
    const userId = profile.data?.user.id;
    if (!userId || UI_PREVIEW || restoredPendingUser.current === userId) return;
    restoredPendingUser.current = userId;
    try {
      const saved = restorePending(userId, null);
      if (!saved) return;
      pendingRef.current = saved;
      setPendingRequest(saved);
      setPrompt(saved.prompt);
      setAspectRatio(saved.aspectRatio ?? "auto");
      setStyle(saved.style ?? "none");
      setNotice(saved.referenceImageSha256?.length
        ? "Có yêu cầu ảnh đính kèm chưa xác định. Hãy nhấn Enter để kiểm tra cùng mã; nếu ảnh chưa được nhận, hãy đính kèm lại đúng ảnh."
        : "Có yêu cầu chưa xác định sau lần gửi trước. Nhấn Enter để kiểm tra cùng mã, không tạo mã mới.");
    } catch {
      setNotice("Trình duyệt không cho lưu trạng thái gửi. Hãy cho phép session storage trước khi tạo ảnh.");
      setNoticeIsError(true);
    }
  }, [profile.data]);
  useEffect(() => {
    if (selected) artworkDialog.current?.showModal();
    else artworkDialog.current?.close();
  }, [selectedArtwork]);
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("welcome") !== "1") return;
    url.searchParams.delete("welcome");
    window.history.replaceState(window.history.state, "", url);
    setWelcomeOpen(true);
  }, []);
  useEffect(() => {
    const dialog = welcomeDialog.current;
    if (!dialog) return;
    if (welcomeOpen && !dialog.open) dialog.showModal();
    if (!welcomeOpen && dialog.open) dialog.close();
  }, [welcomeOpen]);
  const closeWelcome = () => setWelcomeOpen(false);

  const compose = () => {
    promptInput.current?.scrollIntoView({ block: "center" });
    promptInput.current?.focus({ preventScroll: true });
  };

  const visibleArtworks = favoritesOnly ? demoArtworks.filter(artwork => favorites.includes(artwork.id)) : demoArtworks;
  const showArtwork = (artwork: DemoArtwork) => {
    setSelected(artwork);
    setCopyNotice("");
  };

  const setPending = (value: PendingGeneration | null) => {
    pendingRef.current = value;
    setPendingRequest(value);
  };

  const attachImage = async (files: File[]) => {
    const combined = [...referenceImage];
    for (const file of files) {
      const validationError = validateReferenceImage(file);
      if (validationError) { setNotice(validationError); setNoticeIsError(true); return; }
      if (!combined.some(existing => existing.name === file.name && existing.size === file.size && existing.lastModified === file.lastModified)) combined.push(file);
    }
    if (combined.length > MAX_REFERENCE_IMAGES) { setNotice(`Chỉ có thể đính kèm tối đa ${MAX_REFERENCE_IMAGES} ảnh.`); setNoticeIsError(true); return; }
    try {
      if (pendingRef.current?.referenceImageSha256?.length) {
        const hashes = await Promise.all(combined.map(referenceImageSha256));
        if (JSON.stringify(hashes) !== JSON.stringify(pendingRef.current.referenceImageSha256)) {
          setNotice("Bộ ảnh này khác yêu cầu đang khôi phục. Hãy chọn đúng các ảnh đã gửi, theo cùng thứ tự.");
          setNoticeIsError(true);
          return;
        }
      }
      setReferenceImage(combined);
      setNotice("");
      setNoticeIsError(false);
    } catch {
      setNotice("Không thể đọc ảnh đính kèm trong trình duyệt.");
      setNoticeIsError(true);
    }
  };

  const submit = async () => {
    if (posting || !profile.data) return;
    const error = validatePrompt(prompt);
    if (error && !pendingRef.current) {
      setNotice(error);
      setNoticeIsError(true);
      compose();
      return;
    }
    if (UI_PREVIEW) {
      setNotice("Tạo ảnh trực tiếp từ Tổng quan cần kết nối backend.");
      return;
    }
    setPromptToast(null);
    setPosting(true);
    setNotice("");
    setNoticeIsError(false);
    try {
      const job = await submitGeneration({
        userId: profile.data.user.id,
        prompt,
        aspectRatio,
        style,
        referenceImage,
        threadId: null,
        pending: pendingRef.current,
        onPendingChange: setPending,
      });
      setReferenceImage([]);
      window.location.assign(`/app/create?job=${encodeURIComponent(job.id)}`);
    } catch (reason) {
      setNotice((reason instanceof Error ? reason.message : "Không gửi được yêu cầu.") +
        (pendingRef.current ? " Nhấn Enter để kiểm tra lại cùng yêu cầu." : ""));
      setNoticeIsError(true);
    } finally {
      setPosting(false);
    }
  };

  const toggleFavorite = (id: string) =>
    setFavorites((current) =>
      current.includes(id)
        ? current.filter((entry) => entry !== id)
        : [...current, id],
    );

  const usePrompt = (text: string) => {
    if (locked) return;
    if (prompt !== text) setPromptToast({ previous: prompt });
    setPrompt(text);
    setWelcomeOpen(false);
    setNotice("");
    setNoticeIsError(false);
    artworkDialog.current?.close();
    setSelected(null);
    requestAnimationFrame(compose);
  };

  const copyPrompt = async () => {
    if (!selected) return;
    try {
      await navigator.clipboard.writeText(selected.prompt);
      setCopyNotice("Đã sao chép mô tả.");
    } catch {
      setCopyNotice(
        "Chưa thể sao chép. Bạn có thể chọn và sao chép văn bản phía trên.",
      );
    }
  };

  return (
    <DashboardLayout
      search={search}
      onSearch={setSearch}
      renderSearchResults={(close) => <DashboardSearchResults query={search.trim()} onSelect={(artwork) => {
        close();
        showArtwork(artwork);
      }} />}
      favoritesOnly={favoritesOnly}
      onFavorites={setFavoritesOnly}
      sidebarUsage={usage}
      onPromptGuide={() => setWelcomeOpen(true)}
    >
      <div className="dashboard-workbench">
        <header className="dashboard-overview">
          <h1>{t("Tổng quan", "Overview")}</h1>
          {!UI_PREVIEW && <ul className="dashboard-overview__stats" aria-label="Tình hình sử dụng">
            <li><span className="dashboard-service-dot" data-health={backendHealthy === null ? undefined : backendHealthy ? "up" : "down"} />
              Backend <strong>{backendHealthy === null ? t("Đang kiểm tra", "Checking") : backendHealthy ? t("Đang phản hồi", "Online") : t("Không xác nhận được", "Unavailable")}</strong></li>
            <li>FLUX API <strong>{usage.error || !usage.data ? t("Chưa xác nhận", "Unknown") : usage.data.configured ? t("Đã cấu hình", "Configured") : t("Chưa cấu hình", "Not configured")}</strong></li>
            <li>{t("Ảnh đã lưu", "Saved images")} <strong>{stats.data?.totals.savedImages ?? "—"}</strong></li>
            <li>{t("Dung lượng", "Storage")} <strong>{stats.data ? numberFormat.format(stats.data.totals.bytes / 1024 ** 2) + " MB" : "—"}</strong></li>
            <li>{t("Thời gian tạo TB", "Mean generation time")} <strong>{durationLabel(stats.data?.averageDurationMs)}</strong></li>
          </ul>}
        </header>
        <div className="dashboard-workbench__body">
          <div className="dashboard-workbench__main">
            <PromptEditor
              prompt={prompt}
              onPrompt={(value) => {
                setPrompt(value);
                setPromptToast(null);
                setNotice("");
                setNoticeIsError(false);
              }}
              inputRef={promptInput}
              notice={noticeIsError ? "" : notice}
              error={noticeIsError ? notice : ""}
              onGenerate={() => { void submit(); }}
              aspectRatio={aspectRatio}
              onAspectRatio={setAspectRatio}
              style={style}
              onStyle={setStyle}
              referenceImage={referenceImage}
              onAttachImage={(file) => { void attachImage(file); }}
              onRemoveImage={(index) => setReferenceImage(current => current.filter((_, itemIndex) => itemIndex !== index))}
              canAttachImage={canAttachImage}
              locked={locked}
              state={posting ? "submitting" : "idle"}
              disabled={posting || !profile.data}
              referenceRecovery={referenceRecovery}
            />
          </div>
          <figure className="dashboard-motion-art">
            <ReferenceArtwork region={{ x: 788, y: 72, width: 391, height: 250 }}
              label="Cô gái và sứa phát quang" className="dashboard-motion-art__image" loading="eager" />
            <ArtworkMotion variant="dashboard" />
            <figcaption>{t("Ảnh minh họa", "Illustration")}</figcaption>
          </figure>
        </div>
      </div>
      <div className="dashboard-sample-chips" role="group" aria-label={t("Dùng prompt mẫu", "Use an example prompt")}>
        <span>{t("Dùng prompt mẫu", "Use an example prompt")}</span>
        {demoArtworks.slice(0, 3).map(artwork => <button key={artwork.id} type="button"
          className="studio-button studio-button--subtle" onClick={() => usePrompt(artwork.prompt)}>{artwork.title}</button>)}
      </div>

      <CreationGallery artworks={visibleArtworks} favorites={favorites} favoritesOnly={favoritesOnly}
        onToggleFavorite={toggleFavorite} onFilter={setFavoritesOnly} onSelect={showArtwork}
        onReset={() => setFavoritesOnly(false)} />

      <section className="dashboard-section" aria-labelledby="recent-live-title">
        <header className="dashboard-section__header">
          <h2 id="recent-live-title">{t("Ảnh gần đây", "Recent images")}</h2>
          <a className="studio-button studio-button--subtle" href="/app/library">{t("Xem thư viện", "View library")}</a>
        </header>
        {recent.error ? <p role="alert">{recent.error}</p> : recent.loading ? <p role="status">{t("Đang tải ảnh…", "Loading images…")}</p>
          : !recent.data?.items.length ? <p>{t("Chưa có ảnh đã lưu.", "No saved images yet.")}</p> :
          <div className="dashboard-recent-grid">
            {recent.data.items.map(image => <RecentImage key={image.id} image={image} duration={recentDurations.get(image.generationId)} />)}
          </div>}
      </section>

      <section className="dashboard-section" aria-labelledby="recent-history-title">
        <header className="dashboard-section__header">
          <h2 id="recent-history-title">{t("Lần tạo gần đây", "Recent generations")}</h2>
          <a className="studio-button studio-button--subtle" href="/app/history">Xem lịch sử</a>
        </header>
        {history.error ? <p role="alert">{history.error}</p> : history.loading && !history.data ? <p role="status">{t("Đang tải lịch sử…", "Loading history…")}</p>
          : !history.data?.items.length ? <p>{t("Chưa có lần tạo ảnh nào.", "No generations yet.")}</p> :
          <div className="dashboard-history-wrap" tabIndex={0} role="region" aria-label="Bảng lần tạo gần đây">
            <table className="dashboard-history">
              <thead><tr><th scope="col">{t("Mô tả", "Prompt")}</th><th scope="col">Model</th><th scope="col">{t("Trạng thái", "Status")}</th><th scope="col">Thời gian</th><th scope="col">{t("Ngày tạo", "Created")}</th></tr></thead>
              <tbody>{history.data.items.map(job => <tr key={job.id}>
                <td><a className="dashboard-truncate" href={"/app/history?job=" + encodeURIComponent(job.id)} title={english ? job.promptEnglish ?? job.prompt : job.prompt}>{english ? job.promptEnglish ?? job.prompt : job.prompt}</a></td>
                <td className="dashboard-metadata">{job.model ? modelLabel(job.model) : "—"}</td>
                <td><span className={"dashboard-job-status dashboard-job-status--" + job.status}>{(english ? englishStatusLabels : statusLabels)[job.status]}</span></td>
                <td className="dashboard-metadata">{durationLabel(job.durationMs)}</td>
                <td className="dashboard-metadata">{Number.isFinite(Date.parse(job.createdAt)) ? dateFormat.format(new Date(job.createdAt)) : "—"}</td>
              </tr>)}</tbody>
            </table>
          </div>}
      </section>

      <dialog
        className="artwork-dialog"
        ref={artworkDialog}
        aria-labelledby="artwork-dialog-title"
        onCancel={() => setSelected(null)}
        onClose={() => setSelected(null)}
        onClick={(event) => {
          if (event.target === event.currentTarget) setSelected(null);
        }}
      >
        {selected && (
          <>
            <div className="artwork-dialog__header">
              <span className="demo-badge">
                Ảnh tham chiếu · Không phải kết quả tạo thật
              </span>
              <button
                className="studio-icon-button"
                onClick={() => setSelected(null)}
                aria-label="Đóng chi tiết ảnh"
              >
                <Icon name="close" />
              </button>
            </div>
            <ReferenceArtwork region={selected.region} label={selected.title} />
            <div className="artwork-dialog__body">
              <span className="section-eyebrow">{selected.category}</span>
              <h2 id="artwork-dialog-title">{selected.title}</h2>
              <p>{selected.prompt}</p>
              <div className="artwork-dialog__actions">
                <button
                  className="studio-button studio-button--primary"
                  onClick={() => usePrompt(selected.prompt)}
                >
                  Dùng mô tả này
                  <Icon name="arrow" size={16} />
                </button>
                <button
                  className="studio-button studio-button--subtle"
                  onClick={copyPrompt}
                >
                  <Icon name="copy" size={16} />
                  Sao chép
                </button>
              </div>
              <span className="artwork-dialog__status" role="status">
                {copyNotice}
              </span>
            </div>
          </>
        )}
      </dialog>
      <dialog className="welcome-dialog" ref={welcomeDialog} aria-label="Khám phá FLUX Studio"
        onCancel={(event) => { event.preventDefault(); closeWelcome(); }}
        onClick={(event) => { if (event.target === event.currentTarget) closeWelcome(); }}>
        <button type="button" className="welcome-dialog__close studio-icon-button" aria-label={t("Đóng", "Close")} onClick={closeWelcome}><Icon name="close" size={18} /></button>
        {welcomeOpen && <AnimatedWelcomeArtwork />}
        <div className="welcome-dialog__footer">
          <span>Minh họa quy trình tạo ảnh.</span>
          <button type="button" className="studio-button studio-button--subtle" disabled={locked}
            onClick={() => usePrompt(t("Một chú mèo cam mặc đồ phi hành gia đứng trên mặt trăng, phía sau là bầu trời đầy sao. Ánh sáng dịu từ bên trái, góc máy cận cảnh. Ảnh chân thực, rõ chi tiết bộ đồ và bộ lông.", "An orange cat in a spacesuit stands on the Moon against a starry sky. Soft light from the left, close-up, realistic fur and suit details."))}>{t("Dùng prompt mẫu", "Use an example prompt")}</button>
        </div>
      </dialog>
      {promptToast && <div className="dashboard-prompt-toast">
        <span role="status">{promptToast.previous.trim() ? "Đã thay bằng prompt mẫu." : "Đã điền prompt mẫu."}</span>
        {promptToast.previous.trim() && <button type="button" className="studio-button studio-button--subtle"
          onClick={() => {
            setPrompt(promptToast.previous);
            setPromptToast(null);
            compose();
          }}>Hoàn tác</button>}
        <button type="button" className="studio-icon-button" aria-label="Đóng thông báo"
          onClick={() => setPromptToast(null)}><Icon name="close" size={16} /></button>
      </div>}
    </DashboardLayout>
  );
}
