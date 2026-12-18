import { useEffect, useRef } from "react";
import Icon from "../ui/Icon";
import MotionSoundOptions from "./MotionSoundOptions";
import { MAX_MOTION_PROMPT, useMotionJob } from "../../hooks/useMotionJob";
import { useAutoGrow } from "../../hooks/useAutoGrow";
import type { VideoSummary } from "../../services/videos";

export type MotionSource = { imageId: string; prompt: string };

const secondsFormat = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 1 });

/**
 * The chat composer in motion mode: the chip names the source image and ✕ / Esc go back to
 * image mode. While a request is being sent the mode cannot be left, so nothing is sent twice.
 */
export default function MotionComposer({ source, onExit, onCreated }: {
  source: MotionSource;
  onExit(): void;
  onCreated(video: VideoSummary): void;
}) {
  const job = useMotionJob(source.imageId);
  const input = useRef<HTMLTextAreaElement>(null);
  useAutoGrow(input, job.prompt);
  const busy = job.submitting || job.suggesting;
  useEffect(() => { input.current?.focus(); }, [source.imageId]);

  const submit = async () => {
    const prompt = job.prompt.trim();
    const id = await job.submit();
    if (!id) return;
    onCreated({
      id, imageId: source.imageId, status: "processing", prompt, durationSeconds: job.duration,
      createdAt: new Date().toISOString(), contentUrl: null,
    });
  };
  const exit = () => { if (!job.submitting) onExit(); };
  const sourceLabel = source.prompt.length > 60 ? source.prompt.slice(0, 60).trimEnd() + "…" : source.prompt;

  return (
    <section className="create-card create-prompt chat-motion-composer" aria-labelledby="motion-composer-title"
      onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); exit(); } }}>
      <h2 id="motion-composer-title" className="sr-only">Tạo ảnh động từ ảnh đã chọn</h2>
      <div className="chat-motion-composer__chip">
        <img src={`/api/v1/images/${encodeURIComponent(source.imageId)}/content`} alt="" />
        <span><strong><Icon name="sparkles" size={13} />Ảnh động từ</strong><span title={source.prompt}>{sourceLabel}</span></span>
        <button type="button" className="studio-icon-button" aria-label="Thoát chế độ ảnh động, quay lại tạo ảnh"
          disabled={job.submitting} onClick={exit}><Icon name="close" size={16} /></button>
      </div>
      <label className="sr-only" htmlFor="motion-composer-prompt">Mô tả chuyển động</label>
      <div className="create-prompt__input">
        <textarea ref={input} id="motion-composer-prompt" value={job.prompt} maxLength={MAX_MOTION_PROMPT} rows={2}
          readOnly={busy} onChange={(event) => { job.setPrompt(event.target.value); job.setError(""); }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void submit();
            }
          }}
          placeholder="Mô tả chuyển động, ví dụ: tóc bay nhẹ, chớp mắt, mặt nước gợn sóng…"
          aria-describedby={job.error ? "motion-composer-error" : "motion-composer-note"} aria-invalid={Boolean(job.error)} />
      </div>
      <div className="create-prompt__footer">
        <div className="create-prompt__tools">
          <button type="button" className="studio-button studio-button--subtle create-example-button" disabled={busy}
            aria-busy={job.suggestionKind === "motion"} onClick={() => { void job.suggest().then((ok) => { if (ok) input.current?.focus(); }); }}>
            {job.suggestionKind === "motion" ? <span className="create-spinner chat-entry__spinner" aria-hidden="true" /> : <Icon name="wand" size={15} />}
            {job.suggestionKind === "motion" ? "Đang gợi ý…" : "Gợi ý"}
          </button>
          <label className="chat-motion-composer__duration">
            <span>Thời lượng <strong>{secondsFormat.format(job.duration)} giây</strong></span>
            <input type="range" min="0.5" max="5" step="0.5" value={job.duration} disabled={busy}
              onChange={(event) => job.setDuration(Number(event.target.value))} />
          </label>
        </div>
        <button type="button" className="studio-button studio-button--primary create-compose-submit"
          disabled={busy || !job.canSubmit} aria-busy={job.submitting} onClick={() => { void submit(); }}>
          {job.submitting ? <span className="create-spinner" aria-hidden="true" /> : <Icon name="sparkles" size={17} />}
          {job.submitting ? "Đang gửi…" : "Tạo ảnh động"}
        </button>
      </div>
      <MotionSoundOptions job={job} disabled={busy} />
      {job.error ? (
        <p className="create-message create-message--error" id="motion-composer-error" role="alert"><Icon name="info" size={15} />{job.error}</p>
      ) : (
        <p className="create-prompt__note" id="motion-composer-note"
          title="Ảnh và mô tả được gửi tới Hugging Face để tạo ảnh động; gợi ý dùng Gemini. Lượt dùng phụ thuộc quota.">
          <Icon name="info" size={14} />Ảnh và mô tả được gửi tới Hugging Face; gợi ý dùng Gemini. Nhấn Esc để quay lại tạo ảnh.
        </p>
      )}
    </section>
  );
}
