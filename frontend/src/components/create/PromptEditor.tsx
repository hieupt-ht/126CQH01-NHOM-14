import { useAutoGrow } from "../../hooks/useAutoGrow";
import { useEffect, useRef, useState, type ClipboardEvent, type RefObject } from "react";
import { aspectOptions, styleOptions, type AspectRatio, type ImageStyle } from "../../domain/generationOptions";
import StylePicker, { StyleArtwork } from "./StylePicker";
import Icon from "../ui/Icon";
import { MAX_PROMPT_LENGTH } from "../../domain/prompt";
import { MAX_REFERENCE_IMAGES, REFERENCE_IMAGE_TYPES } from "../../services/generationSubmission";
import { UI_PREVIEW } from "../../services/uiPreview";
import "../../pages/create/CreateImagePage.css";

export type GenerationState =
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

export default function PromptEditor({
  prompt,
  onPrompt,
  inputRef,
  error,
  locked,
  style, onStyle,
  aspectRatio, onAspectRatio, state, onGenerate, disabled,
  referenceImage, onAttachImage, onRemoveImage, canAttachImage, referenceRecovery, maxImages = MAX_REFERENCE_IMAGES,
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
  /** Attachments the server still accepts; lower when the thread continues from a previous image. */
  maxImages?: number;
}) {
  const [picker, setPicker] = useState<"style" | "ratio" | null>(null);
  useAutoGrow(inputRef, prompt);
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
    const chat = host.closest<HTMLElement>(".chat-create__main");
    const chatComposer = host.closest<HTMLElement>(".chat-create__composer");
    const viewportEdges = () => ({
      top: Math.max(viewport?.offsetTop ?? 0, document.querySelector(".studio-topbar")?.getBoundingClientRect().bottom ?? 0) + 12,
      bottom: (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight) - 12,
    });
    const fitPanel = () => {
      const edges = viewportEdges();
      const otherHeight = host.getBoundingClientRect().height - pickerPanel.getBoundingClientRect().height;
      let availableHeight = edges.bottom - edges.top;
      if (chat && chatComposer) {
        const chatBox = chat.getBoundingClientRect();
        const headerBottom = chat.querySelector(".chat-create__header")?.getBoundingClientRect().bottom ?? chatBox.top;
        const composerChrome = chatComposer.getBoundingClientRect().height - host.getBoundingClientRect().height;
        // The chat clips its children. Budget within that container, keeping its
        // header, composer padding, prompt and wrapping toolbar outside the list.
        availableHeight = Math.min(edges.bottom, chatBox.bottom - chat.clientTop) -
          Math.max(edges.top, headerBottom) - composerChrome;
      }
      const height = Math.min(pickerPanel.scrollHeight + 2, Math.max(0, availableHeight - otherHeight));
      const maxHeight = `${Math.floor(height)}px`;
      if (pickerPanel.style.maxHeight !== maxHeight) pickerPanel.style.maxHeight = maxHeight;
    };
    const revealComposer = () => {
      fitPanel();
      // A fixed-height chat has its own scrolling timeline; moving the page
      // cannot reveal a composer clipped by that chat's bottom edge.
      if (chat) return;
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
    if (chat) observer.observe(chat);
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
        <input ref={imageInput} className="sr-only" type="file" accept="image/png,image/jpeg,image/webp" aria-label="Chọn ảnh tham chiếu" multiple disabled={!canAttachImage || referenceImage.length >= maxImages} onChange={(event) => { const files = Array.from(event.currentTarget.files ?? []); event.currentTarget.value = ""; if (files.length) onAttachImage(files); }} />
        <button type="button" className="studio-button studio-button--subtle create-example-button" disabled={!canAttachImage || referenceImage.length >= maxImages} onClick={() => imageInput.current?.click()}><Icon name="image" size={15} />Đính kèm</button>
        <button ref={styleTrigger} type="button" className="studio-button studio-button--subtle create-example-button" disabled={locked}
          aria-expanded={picker === "style"} aria-controls="create-style-popover" onClick={() => setPicker(picker === "style" ? null : "style")}>
          {style === "none" ? <Icon name="image" size={15} /> : <StyleArtwork style={style} />}
          Phong cách{style !== "none" && <span>{styleOptions.find(option => option.value === style)?.label}</span>}<Icon name="chevron" size={13} />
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
