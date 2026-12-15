import { useLanguage } from "../../services/language";
import { useAutoGrow } from "../../hooks/useAutoGrow";
import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type RefObject } from "react";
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
  continuation,
  onPrompt,
  inputRef,
  error,
  notice,
  locked,
  style, onStyle,
  aspectRatio, onAspectRatio, state, onGenerate, disabled, submitHint,
  referenceImage, onAttachImage, onRemoveImage, canAttachImage, referenceRecovery, maxImages = MAX_REFERENCE_IMAGES,
}: {
  prompt: string;
  continuation?: boolean;
  onPrompt: (value: string) => void;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  error: string;
  notice?: string;
  locked: boolean;
  style: ImageStyle;
  onStyle: (value: ImageStyle) => void;
  aspectRatio: AspectRatio;
  onAspectRatio: (value: AspectRatio) => void;
  state: GenerationState;
  onGenerate: () => void;
  submitHint?: string;
  disabled: boolean;
  referenceImage: File[];
  onAttachImage: (files: File[]) => void;
  onRemoveImage: (index: number) => void;
  canAttachImage: boolean;
  referenceRecovery: boolean;
  /** Attachments the server still accepts; lower when the thread continues from a previous image. */
  maxImages?: number;
}) {
  const { english, t } = useLanguage();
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
  const busy = ["submitting", "queued", "processing", "saving"].includes(state);
  const closePicker = () => {
    setPicker(null);
    (picker === "style" ? styleTrigger : ratioTrigger).current?.focus({ preventScroll: true });
  };
  useLayoutEffect(() => {
    if (!picker || locked) return;
    const popup = panel.current;
    const trigger = (picker === "style" ? styleTrigger : ratioTrigger).current;
    const host = composer.current;
    if (!popup || !trigger || !host) return;
    popup.showPopover();
    const viewport = window.visualViewport;
    const position = () => {
      const anchor = trigger.getBoundingClientRect();
      const viewportLeft = viewport?.offsetLeft ?? 0;
      const viewportTop = viewport?.offsetTop ?? 0;
      const viewportWidth = viewport?.width ?? window.innerWidth;
      const top = Math.max(viewportTop, document.querySelector(".studio-topbar")?.getBoundingClientRect().bottom ?? 0) + 12;
      const bottom = viewportTop + (viewport?.height ?? window.innerHeight) - 12;
      const scrollBox = host.closest(".chat-timeline")?.getBoundingClientRect();
      const visibleTop = Math.max(top, scrollBox?.top ?? top);
      const visibleBottom = Math.min(bottom, scrollBox?.bottom ?? bottom);
      popup.style.visibility = anchor.bottom <= visibleTop || anchor.top >= visibleBottom ? "hidden" : "";
      const width = Math.max(0, Math.min(picker === "style" ? host.clientWidth : 248, viewportWidth - 24));
      const left = picker === "style" ? host.getBoundingClientRect().left : anchor.left;
      const above = Math.max(0, anchor.top - top - 8);
      const below = Math.max(0, bottom - anchor.bottom - 8);
      popup.style.width = width + "px";
      popup.style.left = Math.max(viewportLeft + 12, Math.min(left, viewportLeft + viewportWidth - width - 12)) + "px";
      const openUp = above >= Math.min(440, popup.scrollHeight + 2) || above >= below;
      popup.style.maxHeight = Math.min(440, openUp ? above : below) + "px";
      popup.style.top = Math.max(top, openUp ? anchor.top - popup.offsetHeight - 8 : anchor.bottom + 8) + "px";
    };
    position();
    const selected = popup.querySelector<HTMLInputElement>("input:checked");
    selected?.focus({ preventScroll: true });
    if (picker === "style") {
      const card = selected?.closest<HTMLElement>(".style-card");
      const strip = card?.closest<HTMLElement>(".style-picker__grid");
      if (card && strip) strip.scrollLeft += card.getBoundingClientRect().left - strip.getBoundingClientRect().left - 5;
    } else {
      selected?.closest("label")?.scrollIntoView({ block: "nearest" });
    }
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    viewport?.addEventListener("resize", position);
    viewport?.addEventListener("scroll", position);
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
      viewport?.removeEventListener("resize", position);
      viewport?.removeEventListener("scroll", position);
      if (popup.matches(":popover-open")) popup.hidePopover();
    };
  }, [picker, locked]);

  useEffect(() => {
    if (!picker || locked) { setPicker(null); return; }
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !composer.current?.contains(event.target)) setPicker(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setPicker(null);
        (picker === "style" ? styleTrigger : ratioTrigger).current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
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
            <h2 id="prompt-title">{t("Bạn muốn tạo hình ảnh gì?", "What image do you want to create?")}</h2>
            <p>
              Hãy mô tả rõ chủ thể, bối cảnh, ánh sáng hoặc phong cách bạn muốn
              thử.
            </p>
          </div>
        </div>
        <span className="create-prompt__count">{prompt.length}/{MAX_PROMPT_LENGTH} {t("ký tự", "characters")}</span>
      </div>
        {picker && <div ref={panel} id={picker === "style" ? "create-style-popover" : "create-ratio-popover"} className={`create-picker-popover create-picker-popover--${picker}`} popover="manual" role="region" aria-label={picker === "style" ? "Chọn phong cách" : "Chọn khung hình"}
          onKeyDown={event => { if (event.key === "Enter" && event.target instanceof HTMLInputElement) { event.preventDefault(); closePicker(); } }}>
          <div className="create-picker-popover__header"><strong>{picker === "style" ? "Chọn phong cách" : "Tỷ lệ khung hình"}</strong><button type="button" className="studio-icon-button" aria-label="Đóng bảng chọn" onClick={closePicker}><Icon name="close" size={16} /></button></div>
          {picker === "style" ? <StylePicker value={style} onChange={onStyle} disabled={locked} onCommit={closePicker} horizontal /> :
            <fieldset className="create-ratio-menu" disabled={locked}><legend className="sr-only">Khung hình</legend>
              {aspectOptions.map(option => <label key={option.value}>
                <input type="radio" name="aspectRatio" value={option.value} checked={aspectRatio === option.value} onChange={() => onAspectRatio(option.value)} onClick={event => { if (event.detail > 0) closePicker(); }} />
                <span className="create-ratio-menu__preview" aria-hidden="true"><span className="create-ratio__shape" style={{ aspectRatio: option.ratio, width: option.value === "9:16" ? 13 : option.value === "3:4" ? 17 : 24 }} /></span>
                <span className="create-ratio-menu__label"><strong>{option.value === "auto" ? "Ảnh gốc" : option.value}</strong><small>{option.value === "auto" ? "Tự động" : (english ? option.labelEnglish : option.label)}</small></span>
                {aspectRatio === option.value && <Icon name="check" size={15} />}
              </label>)}
              <p>Giữ toàn bộ ảnh, thêm viền trắng để vừa tỷ lệ đã chọn.</p>
            </fieldset>}
        </div>}
      <label className={continuation ? "sr-only" : "create-prompt__label"} htmlFor="create-prompt">
        {continuation ? t("Mô tả chỉnh sửa ảnh", "Describe your edits") : t("Mô tả ảnh bạn muốn tạo", "Describe the image you want to create")}
      </label>
      <div className="create-prompt__input">
      {style !== "none" && <div className="create-style-chip" aria-label={`Phong cách đã chọn: ${styleOptions.find(option => option.value === style)?.[english ? "labelEnglish" : "label"]}`}>
        <StyleArtwork style={style} />
        <strong>{styleOptions.find(option => option.value === style)?.[english ? "labelEnglish" : "label"]}</strong>
        <button type="button" aria-label="Bỏ phong cách đã chọn" disabled={locked} onClick={() => onStyle("none")}><Icon name="close" size={14} /></button>
      </div>}
      <textarea
        ref={inputRef}
        id="create-prompt"
        lang={english ? "en" : "vi"}
        dir="auto"
        value={prompt}
        readOnly={locked}
        onChange={(event) => onPrompt(event.target.value)}
        onPaste={capturePastedImage}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            if (!disabled) onGenerate();
          }
        }}
        placeholder={continuation ? t("Ví dụ: Đổi ánh sáng sang màu vàng ấm và thêm sương ở hậu cảnh…", "Example: Use warm golden light and add mist in the background…") : t("Ví dụ: Một căn phòng tối giản với cửa sổ lớn nhìn ra cực quang…", "Example: A minimalist room overlooking the northern lights…")}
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
        <button type="button" className="studio-button studio-button--subtle create-example-button create-example-button--attach" aria-label="Đính kèm ảnh tham chiếu" title="Đính kèm ảnh tham chiếu" disabled={!canAttachImage || referenceImage.length >= maxImages} onClick={() => imageInput.current?.click()}><Icon name="paperclip" size={18} /></button>
        <button ref={styleTrigger} type="button" className="studio-button studio-button--subtle create-example-button" disabled={locked}
          aria-expanded={picker === "style"} aria-controls="create-style-popover" onClick={() => setPicker(picker === "style" ? null : "style")}>
          <Icon name="palette" size={18} />
          <span>{style === "none" ? t("Phong cách", "Style") : styleOptions.find(option => option.value === style)?.[english ? "labelEnglish" : "label"]}</span><Icon name="chevron" size={13} />
        </button>
        <button ref={ratioTrigger} type="button" className="studio-button studio-button--subtle create-example-button" disabled={locked}
          aria-label={`Khung hình ${aspectRatio === "auto" ? t("Gốc", "Original") : aspectRatio}`} aria-expanded={picker === "ratio"} aria-controls="create-ratio-popover" onClick={() => setPicker(picker === "ratio" ? null : "ratio")}>
          <Icon name="frame" size={18} /><span>{aspectRatio === "auto" ? t("Gốc", "Original") : aspectRatio}</span><Icon name="chevron" size={13} />
        </button>
        </div>
        {submitHint && <span id="create-submit-hint" className="create-submit-hint" role="status">{submitHint}</span>}
        <button type="button" className="studio-button studio-button--primary create-compose-submit" aria-describedby={submitHint ? "create-submit-hint" : undefined} onClick={onGenerate} disabled={disabled} aria-busy={busy}>
          {busy ? <span className="create-spinner" aria-hidden="true" /> : <Icon name="arrow-up" size={17} />}
          {busy ? t("Đang xử lý…", "Processing…") : t("Tạo ảnh", "Create image")}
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
            : t("Mô tả và ảnh đính kèm (nếu có) được gửi đến Cloudflare khi bạn nhấn Tạo ảnh. Ảnh tham chiếu được giữ tạm trên máy chủ trong lúc gửi xử lý.", "Your prompt and any attachments are sent to Cloudflare when you create an image. Reference images are stored temporarily while the request is sent.")}
        </p>
      )}
      {notice && <p className="create-message" role="status">{notice}</p>}
    </section>
  );
}
