import { useEffect, useRef, useState, type ClipboardEvent, type RefObject } from "react";
import { aspectOptions, styleOptions, type AspectRatio, type ImageStyle } from "../../domain/generationOptions";
import StylePicker, { StyleArtwork } from "../../components/create/StylePicker";
import DashboardLayout from "../../layouts/DashboardLayout";
import Icon from "../../components/ui/Icon";
import StudioHero from "../../components/dashboard/StudioHero";
import { MAX_PROMPT_LENGTH, validatePrompt } from "../../domain/prompt";
import "./CreateImagePage.css";
import {
  restorePending,
  clearPending,
  type PendingGeneration,
} from "../../services/pendingGeneration";
import { api, ApiError, type UserProfile } from "../../services/api";
import { MAX_REFERENCE_IMAGES, REFERENCE_IMAGE_TYPES, referenceImageSha256, submitGeneration, validateReferenceImage } from "../../services/generationSubmission";
import { UI_PREVIEW } from "../../services/uiPreview";
import { useResource } from "../../services/resources";
import type { ImageRecord, Page, StatsRecord, UsageRecord } from "../../services/resources";
import type { GenerationRecord } from "../../services/resources";
import MotionPreview from "../../components/create/MotionPreview";

type GenerationState =
  | "idle"
  | "submitting"
  | "queued"
  | "processing"
  | "saving"
  | "succeeded"
  | "failed"
  | "needs_review"
  | "preview"
  | "not_found"
  | "status_error";

function CreateHero() {
  return (
    <StudioHero id="create-page-title" eyebrow="AI IMAGE STUDIO" title={<>
          Biến ý tưởng của bạn
          <br />
          <span>thành hình ảnh.</span>
        </>} description={<>
          Mô tả điều bạn đang hình dung. FLUX STUDIO sẽ giúp bạn bắt đầu từ một
          khung hình đầy cảm hứng.
        </>} />
  );
}

function PromptEditor({
  prompt,
  onPrompt,
  inputRef,
  error,
  locked,
  style, onStyle,
  aspectRatio, onAspectRatio, state, onGenerate, disabled,
  referenceImage, onAttachImage, onRemoveImage, canAttachImage, referenceRecovery,
}: {
  prompt: string;
  onPrompt: (value: string) => void;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  error: string;
  locked: boolean;
  style: ImageStyle;
  onStyle: (value: ImageStyle) => void;
  aspectRatio: AspectRatio;
  onAspectRatio: (value: AspectRatio) => void;
  state: GenerationState;
  onGenerate: () => void;
  disabled: boolean;
  referenceImage: File[];
  onAttachImage: (files: File[]) => void;
  onRemoveImage: (index: number) => void;
  canAttachImage: boolean;
  referenceRecovery: boolean;
}) {
  const [picker, setPicker] = useState<"style" | "ratio" | null>(null);
  const composer = useRef<HTMLElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const styleTrigger = useRef<HTMLButtonElement>(null);
  const ratioTrigger = useRef<HTMLButtonElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const [previewUrls, setPreviewUrls] = useState<string[]>([]);
  useEffect(() => {
    const urls = referenceImage.map(file => URL.createObjectURL(file));
    setPreviewUrls(urls);
    return () => urls.forEach(URL.revokeObjectURL);
  }, [referenceImage]);
  const capturePastedImage = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const images = Array.from(event.clipboardData.items)
      .filter((item) => item.kind === "file" && REFERENCE_IMAGE_TYPES.includes(item.type))
      .map(item => item.getAsFile()).filter((file): file is File => Boolean(file));
    if (!images.length) return;
    event.preventDefault();
    onAttachImage(images);
  };
  const busy = ["queued", "processing", "saving"].includes(state);
  const closePicker = () => {
    setPicker(null);
    (picker === "style" ? styleTrigger : ratioTrigger).current?.focus();
  };
  useEffect(() => {
    if (!picker || locked) { setPicker(null); return; }
    const host = composer.current;
    const pickerPanel = panel.current;
    if (!host || !pickerPanel) return;
    const viewport = window.visualViewport;
    const viewportEdges = () => ({
      top: Math.max(viewport?.offsetTop ?? 0, document.querySelector(".studio-topbar")?.getBoundingClientRect().bottom ?? 0) + 12,
      bottom: (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight) - 12,
    });
    const fitPanel = () => {
      const edges = viewportEdges();
      const otherHeight = host.getBoundingClientRect().height - pickerPanel.getBoundingClientRect().height;
      // Reserve space for the prompt and toolbar; scroll only the choices when needed.
      const height = Math.min(pickerPanel.scrollHeight + 2, Math.max(160, edges.bottom - edges.top - otherHeight));
      const maxHeight = `${Math.floor(height)}px`;
      if (pickerPanel.style.maxHeight !== maxHeight) pickerPanel.style.maxHeight = maxHeight;
    };
    const revealComposer = () => {
      fitPanel();
      const box = host.getBoundingClientRect();
      const edges = viewportEdges();
      if (box.top < edges.top || box.bottom > edges.bottom) {
        window.scrollBy({ top: box.top - edges.top, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      }
    };
    pickerPanel.querySelector<HTMLInputElement>('input:checked')?.focus({ preventScroll: true });
    const frame = requestAnimationFrame(revealComposer);
    const observer = new ResizeObserver(fitPanel);
    observer.observe(host);
    window.addEventListener("resize", revealComposer);
    viewport?.addEventListener("resize", revealComposer);
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !composer.current?.contains(event.target)) setPicker(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setPicker(null);
        (picker === "style" ? styleTrigger : ratioTrigger).current?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", revealComposer);
      viewport?.removeEventListener("resize", revealComposer);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [picker, locked]);
  return (
    <section
      className="create-card create-prompt"
      ref={composer}
      aria-labelledby="prompt-title"
    >
      <div className="create-card__heading">
        <div>
          <span className="create-card__icon">
            <Icon name="wand" size={17} />
          </span>
          <div>
            <h2 id="prompt-title">Bạn muốn tạo hình ảnh gì?</h2>
            <p>
              Hãy mô tả rõ chủ thể, bối cảnh, ánh sáng hoặc phong cách bạn muốn
              thử.
            </p>
          </div>
        </div>
        <span className="create-prompt__count">{prompt.length}/{MAX_PROMPT_LENGTH} ký tự</span>
      </div>
        {picker && <div ref={panel} id={picker === "style" ? "create-style-popover" : "create-ratio-popover"} className={`create-picker-popover create-picker-popover--${picker}`} role="region" aria-label={picker === "style" ? "Chọn phong cách" : "Chọn khung hình"}
          onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); closePicker(); } }}>
          <div className="create-picker-popover__header"><strong>{picker === "style" ? "Chọn phong cách" : "Tỷ lệ khung hình"}</strong><button type="button" className="studio-icon-button" aria-label="Đóng bảng chọn" onClick={closePicker}><Icon name="close" size={16} /></button></div>
          {picker === "style" ? <StylePicker value={style} onChange={onStyle} disabled={locked} onCommit={closePicker} /> :
            <fieldset className="create-ratio-menu" disabled={locked}><legend className="sr-only">Khung hình</legend>
              {aspectOptions.map(option => <label key={option.value}>
                <input type="radio" name="aspectRatio" value={option.value} checked={aspectRatio === option.value} onChange={event => { onAspectRatio(option.value); if ((event.nativeEvent as MouseEvent).detail > 0) closePicker(); }} onClick={event => { if (event.detail > 0 && aspectRatio === option.value) closePicker(); }} />
                <span className="create-ratio-menu__preview" aria-hidden="true"><span className="create-ratio__shape" style={{ aspectRatio: option.ratio, width: option.value === "9:16" ? 26 : option.value === "3:4" ? 34 : 44 }} /></span>
                <span>{option.value === "auto" ? "Ảnh gốc" : option.value} <small>{option.value === "auto" ? "Tự động" : option.label}</small></span>
                {aspectRatio === option.value && <Icon name="check" size={15} />}
              </label>)}
              <p>Giữ toàn bộ ảnh, thêm viền trắng để vừa tỷ lệ đã chọn.</p>
            </fieldset>}
        </div>}
      <label className="sr-only" htmlFor="create-prompt">
        Mô tả hình ảnh muốn tạo
      </label>
      <div className="create-prompt__input">
      {style !== "none" && <div className="create-style-chip" aria-label={`Phong cách đã chọn: ${styleOptions.find(option => option.value === style)?.label}`}>
        <StyleArtwork style={style} />
        <strong>{styleOptions.find(option => option.value === style)?.label}</strong>
        <button type="button" aria-label="Bỏ phong cách đã chọn" disabled={locked} onClick={() => onStyle("none")}><Icon name="close" size={14} /></button>
      </div>}
      <textarea
        ref={inputRef}
        id="create-prompt"
        value={prompt}
        readOnly={locked}
        onChange={(event) => onPrompt(event.target.value)}
        onPaste={capturePastedImage}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            onGenerate();
          }
        }}
        placeholder="Ví dụ: Một căn phòng tối giản với cửa sổ lớn nhìn ra cực quang, ánh sáng xanh tím dịu..."
        aria-describedby={error ? "create-prompt-error" : "create-prompt-note"}
        aria-invalid={Boolean(error)}
        rows={2}
      />
      {referenceImage.length > 0 && (
        <div className="create-reference-images" aria-label={`${referenceImage.length} ảnh tham chiếu đã chọn`}>
          {referenceImage.map((file, index) => <div className="create-reference-image" key={`${file.name}-${file.size}-${index}`}>
            <img src={previewUrls[index]} alt={`Xem trước ảnh tham chiếu ${index + 1}`} />
            <div><strong>{file.name || "Ảnh đã dán"}</strong><span>{(file.size / 1024 / 1024).toFixed(2)} MiB</span></div>
            <button type="button" className="studio-icon-button" aria-label={`Bỏ ảnh tham chiếu ${index + 1}`} disabled={!canAttachImage} onClick={() => onRemoveImage(index)}><Icon name="close" size={16} /></button>
          </div>)}
        </div>
      )}
      {referenceRecovery && !referenceImage.length && (
        <p className="create-reference-image__recovery" role="status">Yêu cầu trước có ảnh tham chiếu. Hãy chọn hoặc dán lại đúng bộ ảnh để khôi phục nếu yêu cầu chưa được nhận.</p>
      )}
      </div>
      <div className="create-prompt__footer">
        <div className="create-prompt__tools">
        <input ref={imageInput} className="sr-only" type="file" accept="image/png,image/jpeg,image/webp" aria-label="Chọn ảnh tham chiếu" multiple disabled={!canAttachImage || referenceImage.length >= MAX_REFERENCE_IMAGES} onChange={(event) => { const files = Array.from(event.currentTarget.files ?? []); event.currentTarget.value = ""; if (files.length) onAttachImage(files); }} />
        <button type="button" className="studio-button studio-button--subtle create-example-button" disabled={!canAttachImage || referenceImage.length >= MAX_REFERENCE_IMAGES} onClick={() => imageInput.current?.click()}><Icon name="image" size={15} />Đính kèm</button>
        <button ref={styleTrigger} type="button" className="studio-button studio-button--subtle create-example-button" disabled={locked}
          aria-expanded={picker === "style"} aria-controls="create-style-popover" onClick={() => setPicker(picker === "style" ? null : "style")}>
          <Icon name="image" size={15} />Phong cách<Icon name="chevron" size={13} />
        </button>
        <button ref={ratioTrigger} type="button" className="studio-button studio-button--subtle create-example-button" disabled={locked}
          aria-expanded={picker === "ratio"} aria-controls="create-ratio-popover" onClick={() => setPicker(picker === "ratio" ? null : "ratio")}>
          <Icon name="grid" size={15} />Khung hình <span>{aspectRatio === "auto" ? "Gốc" : aspectRatio}</span><Icon name="chevron" size={13} />
        </button>
        </div>
        <button type="button" className="studio-button studio-button--primary create-compose-submit" onClick={onGenerate} disabled={disabled} aria-busy={busy}>
          {busy ? <span className="create-spinner" aria-hidden="true" /> : <Icon name="sparkles" size={17} />}
          {busy ? "Đang xử lý…" : "Tạo ảnh"}
        </button>

      </div>
      {error ? (
        <p
          className="create-message create-message--error"
          id="create-prompt-error"
          role="alert"
        >
          <Icon name="info" size={15} />
          {error}
        </p>
      ) : (
        <p className="create-prompt__note" id="create-prompt-note">
          <Icon name="info" size={14} />
          {UI_PREVIEW
            ? "Viết mô tả để xem thử thao tác trên giao diện."
            : "Mô tả và ảnh đính kèm (nếu có) được gửi đến Cloudflare khi bạn nhấn Tạo ảnh. Ảnh tham chiếu được giữ tạm trên máy chủ trong lúc gửi xử lý."}
        </p>
      )}
    </section>
  );
}

function GenerationPanel({
  usage,
  model, usageError, usageLoading,
}: {
  usage: UsageRecord | null;
  model: string;
  usageError: string;
  usageLoading: boolean;
}) {
  const available = !UI_PREVIEW && !usageLoading && !usageError && usage !== null;
  const reset = available && Number.isFinite(Date.parse(usage.resetAt))
    ? new Intl.DateTimeFormat("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit", timeZone: "Asia/Ho_Chi_Minh" }).format(new Date(usage.resetAt)) : null;
  return (
    <aside
      className="create-card create-generation"
      aria-labelledby="generation-title"
    >
      <div className="create-card__heading create-generation__heading">
        <div>
          <span className="create-card__icon">
            <Icon name="sparkles" size={17} />
          </span>
          <h2 id="generation-title">Thông tin tạo ảnh</h2>
        </div>
        <span className="create-card__label">FLUX</span>
      </div>
      <p className="create-generation__intro">
        Chọn phong cách và khung hình ngay dưới ô mô tả, rồi nhấn Tạo ảnh để bắt đầu.
      </p>
      <div className="create-generation__field">
        <span>Model</span>
        <div className="create-readonly">
          <Icon name="bolt" size={16} />
          <strong>{model}</strong>
          <span className="create-readonly__dot" />
        </div>
      </div>
      <dl className="usage-card__metrics">
        <div><dt>Lượt hôm nay</dt><dd>{available ? `${usage.acceptedToday} / ${usage.grantedToday}` : usageLoading ? "Đang tải…" : "Không khả dụng"}</dd></div>
      </dl>
      {available && usage.grantedToday > 0 ? <progress className="usage-card__progress" max={usage.grantedToday} value={Math.min(usage.acceptedToday, usage.grantedToday)} aria-label="Tỷ lệ lượt đã nhận trong hạn mức cá nhân" /> : <div className="usage-card__progress-placeholder" aria-hidden="true" />}
      <dl className="usage-card__metrics"><div><dt>Còn có thể dùng</dt><dd>{available ? usage.remainingToday : "—"}</dd></div></dl>
      <p className="create-side-note">{reset ? `Đặt lại ${reset} (giờ Việt Nam).` : "Chưa có thời điểm đặt lại."}</p>
      <p className="create-side-note">Lượt đã nhận khác số ảnh thành công. Lượt khả dụng còn phụ thuộc hạn mức chung.</p>
      {usageError && <p className="create-side-note" role="alert">{usageError}</p>}
      {available && !usage.configured && <p className="create-side-note">Dịch vụ tạo ảnh chưa được bật.</p>}
      {available && usage.remainingToday === 0 && <p className="create-side-note" role="status">Hiện không còn lượt khả dụng.</p>}
    </aside>
  );
}

function StorageCard({ stats, loading, error }: { stats: StatsRecord | null; loading: boolean; error: string }) {
  const available = !UI_PREVIEW && !loading && !error && stats !== null;
  const bytes = available ? stats.totals.bytes : 0;
  const size = bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(2)} GB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return <section className="create-card create-generation" aria-labelledby="storage-title">
    <div className="create-card__heading create-generation__heading"><div><span className="create-card__icon"><Icon name="image" size={17} /></span><h2 id="storage-title">Ảnh đang lưu</h2></div><a className="create-side-link" href="/app/library">Xem thư viện</a></div>
    <dl className="usage-card__metrics"><div><dt>Số ảnh</dt><dd>{available ? stats.totals.savedImages : "—"}</dd></div><div><dt>Dung lượng</dt><dd>{available ? size : loading ? "Đang tải…" : "Không khả dụng"}</dd></div></dl>
    {error && <p className="create-side-note" role="alert">{error}</p>}
    <p className="create-side-note">Dung lượng ảnh trong thư viện, không phải credit dịch vụ hay quota lưu trữ được cấp.</p>
  </section>;
}

function StateIcon({ state }: { state: GenerationState }) {
  if (state === "succeeded") return <Icon name="check" size={18} />;
  if (state === "failed" || state === "status_error" || state === "not_found")
    return <Icon name="info" size={18} />;
  if (state === "needs_review") return <Icon name="history" size={18} />;
  return <Icon name="sparkles" size={18} />;
}

function ResultPreview({
  state,
  onReusePrompt,
  onRetryStatus,
}: {
  state: GenerationState;
  onReusePrompt: () => void;
  onRetryStatus: () => void;
}) {
  const copy: Record<
    GenerationState,
    { label: string; title: string; body: string }
  > = {
    idle: {
      label: "CHƯA TẠO",
      title: "Ảnh của bạn sẽ xuất hiện tại đây",
      body: "Bắt đầu bằng một mô tả cụ thể. Kết quả sẽ được hiển thị trong khu vực này.",
    },
    submitting: {
      label: "ĐANG GỬI",
      title: "Đang gửi yêu cầu...",
      body: "Đang gửi yêu cầu tạo ảnh đến máy chủ.",
    },
    queued: {
      label: "QUEUED",
      title: "Đang chờ xử lý",
      body: "Yêu cầu đã được lưu, chờ worker xử lý.",
    },
    processing: {
      label: "PROCESSING",
      title: "Đang tạo ảnh...",
      body: "Dịch vụ AI đang xử lý mô tả đã gửi.",
    },
    saving: {
      label: "SAVING",
      title: "Đang lưu ảnh...",
      body: "Chưa báo hoàn thành cho đến khi backend xác nhận việc lưu ảnh.",
    },
    succeeded: {
      label: "SUCCEEDED",
      title: "Yêu cầu đã hoàn tất",
      body: "Mở thư viện để xem ảnh đã lưu.",
    },
    failed: {
      label: "FAILED",
      title: "Không thể hoàn tất yêu cầu",
      body: "Yêu cầu thất bại. Xem thông tin lỗi hoặc dùng lại mô tả.",
    },
    needs_review: {
      label: "NEEDS REVIEW",
      title: "Chưa xác định được kết quả tạo ảnh.",
      body: "Hãy kiểm tra lịch sử. Không tự động tạo lại yêu cầu.",
    },
    status_error: {
      label: "STATUS ERROR",
      title: "Không tải được trạng thái",
      body: "Không đọc được trạng thái. Nhấn tải lại; không tạo job mới.",
    },
    preview: {
      label: "XEM THỬ",
      title: "Chức năng tạo ảnh sẽ được kết nối sau.",
      body: "Bạn có thể tiếp tục chỉnh sửa mô tả hoặc chọn ví dụ.",
    },
    not_found: {
      label: "KHÔNG TÌM THẤY",
      title: "Không tìm thấy yêu cầu tạo ảnh",
      body: "Mã yêu cầu không hợp lệ hoặc yêu cầu không tồn tại trong tài khoản hiện tại.",
    },
  };
  const current = copy[state];
  const isProgress =
    state === "submitting" || state === "queued" || state === "processing" || state === "saving";
  return (
    <section
      className={`create-card create-result create-result--${state}`}
      aria-labelledby="result-heading"
      aria-live="polite"
    >
      <div className="create-card__heading">
        <div>
          <span className="create-card__icon">
            <StateIcon state={state} />
          </span>
          <div>
            <span className="create-card__label">KẾT QUẢ</span>
            <h2 id="result-heading">Kết quả tạo ảnh</h2>
          </div>
        </div>
        <span className="create-result__state">{current.label}</span>
      </div>
      {
        <div
          className={`create-result__empty ${state === "idle" || isProgress ? "create-result__empty--aurora" : ""}`}
        >
          <span className="create-result__empty-icon">
            {isProgress ? (
              <span className="create-spinner" aria-hidden="true" />
            ) : (
              <StateIcon state={state} />
            )}
          </span>
          <h3>{isProgress ? "Đang tạo ảnh..." : current.title}</h3>
          <p>{current.body}</p>
          {state === "failed" && (
            <button
              type="button"
              className="studio-button studio-button--subtle"
              onClick={onReusePrompt}
            >
              <Icon name="wand" size={15} />
              Dùng lại mô tả
            </button>
          )}
          {state === "status_error" && (
            <button
              type="button"
              className="studio-button studio-button--subtle"
              onClick={onRetryStatus}
            >
              <Icon name="history" size={15} />
              Tải lại trạng thái
            </button>
          )}
          {state === "not_found" && (
            <a
              className="studio-button studio-button--subtle"
              href="/app/create"
            >
              Về trang tạo ảnh
            </a>
          )}
        </div>
      }
    </section>
  );
}

export default function CreateImagePage() {
  const profile = useResource<{ user: UserProfile }>("/auth/me");
  const [prompt, setPrompt] = useState(
    () => new URLSearchParams(window.location.search).get("prompt") ?? "",
  );
  const [state, setState] = useState<GenerationState>("idle");
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>("auto");
  const [style, setStyle] = useState<ImageStyle>("none");
  const [job, setJob] = useState<GenerationRecord | null>(null);
  const [jobId, setJobId] = useState(
    () => new URLSearchParams(window.location.search).get("job") ?? "",
  );
  const [promptError, setPromptError] = useState("");
  const [referenceImage, setReferenceImage] = useState<File[]>([]);
  const [posting, setPosting] = useState(false);
  const [pollAttempt, setPollAttempt] = useState(0);
  const [usageRefreshKey, setUsageRefreshKey] = useState(0);
  const usage = useResource<UsageRecord>("/usage/me", usageRefreshKey);
  const stats = useResource<StatsRecord>("/stats/me", usageRefreshKey);
  const recent = useResource<Page<ImageRecord>>("/images?limit=5", usageRefreshKey);
  const history = useResource<Page<GenerationRecord>>("/generations?limit=8", usageRefreshKey);
  const [motionImage, setMotionImage] = useState<string | null>(null);
  const promptInput = useRef<HTMLTextAreaElement>(null);
  const pending = useRef<PendingGeneration | null>(null);
  useEffect(() => {
    if (UI_PREVIEW) {
      // Discard only the old preview draft, never a real user's unresolved request.
      pending.current = null;
      try {
        clearPending("ui-preview");
      } catch {
        // Preview works even when sessionStorage is blocked.
      }
      return;
    }
    if (!profile.data || jobId) return;
    try {
      const saved = restorePending(profile.data.user.id);
      if (saved) {
        pending.current = saved;
        setPrompt(saved.prompt);
        setAspectRatio(saved.aspectRatio ?? "auto");
        setStyle(saved.style ?? "none");
        setPromptError(saved.referenceImageSha256?.length
          ? "Có yêu cầu ảnh tham chiếu chưa xác định. Nhấn Tạo ảnh để kiểm tra cùng mã; nếu chưa được nhận, hãy đính kèm lại đúng ảnh."
          : "Có yêu cầu chưa xác định sau lần gửi trước. Nhấn Tạo ảnh để kiểm tra cùng mã; không tạo mã mới.");
      }
    } catch {
      setPromptError(
        "Trình duyệt không cho lưu trạng thái gửi. Hãy cho phép session storage trước khi tạo ảnh.",
      );
    }
  }, [profile.data, jobId]);
  const active = Boolean(
    jobId &&
      state !== "not_found" &&
      (!job || ["queued", "processing", "saving"].includes(job.status)),
  );
  const referenceRecovery = Boolean(pending.current?.referenceImageSha256?.length && !referenceImage.length);
  const canAttachImage = !posting && !active && (!pending.current || referenceRecovery);
  const attachImage = async (files: File[]) => {
    const combined = [...referenceImage];
    for (const file of files) {
      const validationError = validateReferenceImage(file);
      if (validationError) { setPromptError(validationError); return; }
      if (!combined.some(existing => existing.name === file.name && existing.size === file.size && existing.lastModified === file.lastModified)) combined.push(file);
    }
    if (combined.length > MAX_REFERENCE_IMAGES) { setPromptError(`Chỉ có thể đính kèm tối đa ${MAX_REFERENCE_IMAGES} ảnh.`); return; }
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
  useEffect(() => {
    if (!jobId) return;
    if (UI_PREVIEW || !/^[a-f0-9]{24}$/i.test(jobId)) {
      setJob(null);
      setState("not_found");
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const result = await api<GenerationRecord>(
          "/generations/" + encodeURIComponent(jobId),
        );
        if (cancelled) return;
        setJob(result);
        setAspectRatio(result.aspectRatio ?? "auto");
        setStyle(result.style ?? "none");
        setState(result.status);
        setPromptError("");
        if (["succeeded", "failed", "needs_review"].includes(result.status)) {
          usage.reload();
          setUsageRefreshKey((value) => value + 1);
        }
        if (["queued", "processing", "saving"].includes(result.status))
          timer = setTimeout(poll, 3000);
      } catch (error) {
        if (cancelled) return;
        if (error instanceof ApiError && error.status === 404) {
          setJob(null);
          setState("not_found");
          setPromptError("");
          return;
        }
        setState("status_error");
        setPromptError(
          error instanceof Error ? error.message : "Không đọc được trạng thái.",
        );
        // Retry only status reads. Never create another inference from a polling error.
      }
    };
    void poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [jobId, pollAttempt]);
  const generate = async () => {
    if (posting || active || state === "not_found" || !profile.data) return;
    const error = validatePrompt(prompt);
    if (error && !pending.current) {
      setPromptError(error);
      promptInput.current?.focus();
      return;
    }
    if (UI_PREVIEW) {
      // No idempotency key, browser pending request, or API call in UI preview.
      setPromptError("");
      setState("preview");
      return;
    }
    setPosting(true);
    setPromptError("");
    try {
      const result = await submitGeneration({
        userId: profile.data.user.id,
        prompt,
        aspectRatio,
        style,
        referenceImage,
        pending: pending.current,
        onPendingChange: (value) => { pending.current = value; },
      });
      setJob(result);
      setReferenceImage([]);
      setJobId(result.id);
      setState(result.status);
      setUsageRefreshKey((value) => value + 1);
      pending.current = null;
      const url = new URL(window.location.href);
      url.searchParams.delete("prompt");
      url.searchParams.set("job", result.id);
      window.history.replaceState(null, "", url);
    } catch (reason) {
      setPromptError(
        (reason instanceof Error ? reason.message : "Không gửi được yêu cầu.") +
          (pending.current
            ? " Nhấn lại để kiểm tra cùng yêu cầu, không tạo mã mới."
            : ""),
      );
    } finally {
      setPosting(false);
    }
  };
  const reset = () => {
    if (active) return;
    setJob(null);
    setReferenceImage([]);
    setJobId("");
    setState("idle");
    pending.current = null;
    if (profile.data) clearPending(profile.data.user.id);
    window.history.replaceState(null, "", "/app/create");
    requestAnimationFrame(() => promptInput.current?.focus());
  };
  return (
    <DashboardLayout
      search=""
      onSearch={() => undefined}
      favoritesOnly={false}
      onFavorites={() => undefined}
      onCompose={() => promptInput.current?.focus()}
      activeItem="create"
      showSearch={false}
    >
      <div className="create-page">
        <CreateHero />
        <div className="create-workspace">
          <div className="create-workspace__main">
          <section className="create-card conversation-intro" aria-labelledby="conversation-heading">
            <span className="section-eyebrow">KHÔNG GIAN SÁNG TẠO</span>
            <h2 id="conversation-heading">Ý tưởng của bạn, từng bước thành hình.</h2>
            <p>Các lần tạo gần đây của bạn được hiển thị bên dưới. Mỗi lần là một yêu cầu riêng trong lịch sử.</p>
            {history.error && <p role="alert">Không tải được lịch sử gần đây. <button type="button" onClick={history.reload}>Thử lại</button></p>}
            {history.loading && !history.data && <p role="status">Đang tải lịch sử…</p>}
            {Boolean(history.data?.items.length) && <details className="conversation-history"><summary>Xem các lần tạo gần đây <span>{history.data?.items.length} yêu cầu</span></summary>{history.data?.items.slice().reverse().map(entry => <article className="conversation-entry" key={entry.id}>
              <div className="conversation-entry__prompt"><span>Bạn</span><p>{entry.prompt}</p></div>
              <div className="conversation-entry__response"><span>FLUX STUDIO</span><p>{entry.status === "succeeded" ? "Ảnh đã sẵn sàng" : entry.status === "failed" ? "Không thể hoàn tất yêu cầu" : entry.status === "needs_review" ? "Kết quả cần kiểm tra" : "Đang xử lý yêu cầu"}</p>
                {entry.imageId && !entry.imageDeleted && <><a href={`/app/images/${entry.imageId}`}><img loading="lazy" src={`/api/v1/images/${entry.imageId}/content`} alt={entry.prompt} /></a><button type="button" className="studio-button studio-button--subtle" onClick={() => setMotionImage(entry.imageId)}>Tạo ảnh động</button></>}
                {entry.imageDeleted && <p>Ảnh đã xóa khỏi thư viện.</p>}
              </div>
            </article>)}</details>}
          </section>
          <PromptEditor
            aspectRatio={aspectRatio} onAspectRatio={setAspectRatio}
            state={state} onGenerate={() => { void generate(); }}
            disabled={posting || active || state === "not_found" || !profile.data}
            style={style} onStyle={setStyle}
            prompt={prompt}
            onPrompt={(value) => {
              setPrompt(value);
              setPromptError("");
            }}
            inputRef={promptInput}
            error={promptError}
            locked={posting || active || Boolean(pending.current)}
            referenceImage={referenceImage}
            onAttachImage={(file) => { void attachImage(file); }}
            onRemoveImage={(index) => setReferenceImage(current => current.filter((_, itemIndex) => itemIndex !== index))}
            canAttachImage={canAttachImage}
            referenceRecovery={referenceRecovery}
          />
        {job?.status === "succeeded" && job.imageId ? (
          <section className="create-card create-result">
            <h2>Ảnh đã được lưu</h2>
            <img
              className="detail-live-art"
              src={"/api/v1/images/" + job.imageId + "/content"}
              alt={job.prompt}
            />
            <p>{job.prompt}</p>
            <div className="create-result__actions">
              <a
                className="studio-button studio-button--primary"
                href={"/app/images/" + job.imageId}
              >
                Xem chi tiết
              </a>
              <a
                className="studio-button studio-button--subtle"
                href={"/api/v1/images/" + job.imageId + "/download"}
              >
                Tải ảnh
              </a>
              <button
                className="studio-button studio-button--subtle"
                onClick={reset}
              >
                Tạo ảnh mới
              </button>
              <button type="button" className="studio-button studio-button--subtle" onClick={() => setMotionImage(job.imageId)}>Tạo ảnh động</button>
            </div>
          </section>
        ) : (
          <ResultPreview
            state={posting ? "submitting" : state}
            onReusePrompt={reset}
            onRetryStatus={() => setPollAttempt((value) => value + 1)}
          />
        )}
        {job?.error && <p role="status">{job.error.message}</p>}
        {active && (
          <p role="status">
            Đang theo dõi yêu cầu: {job?.prompt ?? "Chưa đọc được mô tả"}. Bạn có
            thể chuyển trang và theo dõi trong lịch sử.
          </p>
        )}
        {!recent.error && recent.data && recent.data.items.length > 0 && <section className="create-card create-recent-images" aria-labelledby="recent-images-title">
          <div className="create-card__heading create-recent-images__heading"><div><span className="create-card__icon"><Icon name="image" size={17} /></span><h2 id="recent-images-title">Ảnh gần đây</h2></div><a className="create-side-link" href="/app/library">Xem tất cả</a></div>
          <div className="create-recent-images__grid">{recent.data.items.map(image => <div className="create-recent-images__item" key={image.id}><a href={`/app/images/${image.id}`} aria-label={`Xem ảnh: ${image.prompt || image.title}`}><img loading="lazy" src={image.contentUrl} alt={(image.prompt?.trim() || image.title).slice(0, 100)} /></a><button type="button" className="studio-button studio-button--subtle" aria-label={`Tạo ảnh động từ ${image.title}`} onClick={() => setMotionImage(image.id)}>Tạo ảnh động</button></div>)}</div>
        </section>}
          </div>
          <div className="create-workspace__side">
            <GenerationPanel usage={usage.data} usageError={usage.error} usageLoading={usage.loading} model={job?.model.includes("flux-2-klein-4b") || referenceImage.length > 0 || pending.current?.referenceImageSha256?.length ? "FLUX.2 Klein 4B" : "FLUX.1 Schnell"} />
            <StorageCard stats={stats.data} loading={stats.loading} error={stats.error} />
          </div>
        </div>
      </div>
      {motionImage && <MotionPreview imageId={motionImage} onClose={() => setMotionImage(null)} />}
    </DashboardLayout>
  );
}
