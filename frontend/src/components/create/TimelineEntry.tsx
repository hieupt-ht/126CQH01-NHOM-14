import { useLanguage } from "../../services/language";
import Icon from "../ui/Icon";
import PrivateImage from "../library/PrivateImage";
import MotionResult from "./MotionResult";
import ModelButton from "../model3d/ModelButton";
import { styleOptions } from "../../domain/generationOptions";
import { imageDetailHref } from "../../services/listNavigation";
import type { GenerationRecord } from "../../services/resources";

export const statusLabels: Record<GenerationRecord["status"], string> = {
  queued: "Đang chờ",
  processing: "Đang tạo",
  saving: "Đang lưu",
  succeeded: "Đã lưu ảnh",
  failed: "Không thành công",
  needs_review: "Cần kiểm tra",
};

const progressCopy: Partial<Record<GenerationRecord["status"], string>> = {
  queued: "Yêu cầu đã được nhận, đang chờ đến lượt xử lý.",
  processing: "Dịch vụ AI đang tạo ảnh từ mô tả này.",
  saving: "Đang lưu ảnh. Chỉ báo xong khi ảnh và thông tin đã được lưu.",
};

export function modelLabel(model: string) {
  if (/flux-2-klein/i.test(model)) return "FLUX.2 Klein 4B";
  if (/flux-1-schnell/i.test(model)) return "FLUX.1 Schnell";
  return model;
}

const timeFormat = new Intl.DateTimeFormat("vi-VN", {
  hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit", timeZone: "Asia/Ho_Chi_Minh",
});
const secondsFormat = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 1 });

export const englishStatusLabels: Record<GenerationRecord["status"], string> = { queued: "Queued", processing: "Generating", saving: "Saving", succeeded: "Image saved", failed: "Failed", needs_review: "Needs review" };

export default function TimelineEntry({ job, onFork, onMotion, forking }: {
  job: GenerationRecord;
  onFork(generationId: string): void;
  onMotion?(imageId: string, prompt: string): void;
  forking: boolean;
}) {
  const { english, t } = useLanguage();
  const statusLabel = english ? englishStatusLabels[job.status] : statusLabels[job.status];
  const displayPrompt = english ? job.promptEnglish ?? job.prompt : job.prompt;
  const imageUrl = job.imageId ? "/api/v1/images/" + encodeURIComponent(job.imageId) : "";
  const saved = job.status === "succeeded" && Boolean(job.imageId) && !job.imageDeleted;
  const style = styleOptions.find((option) => option.value === (job.style ?? "none"));
  const created = Number.isFinite(Date.parse(job.createdAt)) ? timeFormat.format(new Date(job.createdAt)) : "";
  const meta = [
    modelLabel(job.model),
    !job.aspectRatio || job.aspectRatio === "auto" ? "Ảnh gốc" : job.aspectRatio,
    style && style.value !== "none" ? (english ? style.labelEnglish : style.label) : null,
    job.durationMs !== null ? secondsFormat.format(job.durationMs / 1000) + " giây" : null,
    created,
  ].filter(Boolean);
  // `usedReferenceImage` is also true for a pure continuation, so only claim a user attachment
  // when the server did not continue from the previous image.
  const attached = Boolean(job.usedReferenceImage) && !job.continuedFromImageId;
  return (
    <li className="chat-entry">
      <div className="chat-entry__prompt">
        <span className="chat-entry__prompt-label">{t("Mô tả hình ảnh", "Image prompt")}</span>
        <p>{displayPrompt}</p>
        {(job.continuedFromImageId || attached) && (
          <span className="chat-entry__tag">
            <Icon name={job.continuedFromImageId ? "wand" : "image"} size={13} />
            {job.continuedFromImageId ? "Sửa tiếp từ ảnh trước" : "Có ảnh tham chiếu đính kèm"}
          </span>
        )}
      </div>
      <div className={`chat-entry__result chat-entry__result--${job.status}`}>
        {saved ? (
          <PrivateImage src={imageUrl + "/content"} title={displayPrompt.slice(0, 100)} className="chat-entry__image"
            href={imageDetailHref(job.imageId!)} />
        ) : (
          <div className="chat-entry__placeholder" role={job.status === "failed" || job.status === "needs_review" ? "status" : undefined}>
            {progressCopy[job.status] ? (
              <><span className="create-spinner chat-entry__spinner" aria-hidden="true" />
                <strong>{statusLabel}</strong><span>{progressCopy[job.status]}</span></>
            ) : job.status === "succeeded" ? (
              <><Icon name="image" size={18} /><strong>Ảnh đã bị xóa</strong>
                <span>Lần tạo vẫn được giữ trong lịch sử.</span></>
            ) : (
              <><Icon name="info" size={18} /><strong>{statusLabel}</strong>
                <span>{job.error?.message ?? (job.status === "needs_review"
                  ? "Chưa xác định được kết quả. Không tự động tạo lại."
                  : "Yêu cầu không hoàn tất.")}</span></>
            )}
          </div>
        )}
        <div className="chat-entry__meta">
          {saved && <span className={`chat-entry__status chat-entry__status--${job.status}`}>{statusLabel}</span>}
          <span>{meta.join(" · ")}</span>
        </div>
        {saved && (
          <div className="chat-entry__actions">
            <a className="studio-button studio-button--subtle" href={imageUrl + "/download"} aria-label={t("Tải ảnh", "Download image")} title={t("Tải ảnh", "Download image")}>
              <Icon name="download" size={16} />
            </a>
            <a className="studio-button studio-button--subtle" href={imageDetailHref(job.imageId!)} aria-label={t("Mở chi tiết", "View details")} title={t("Mở chi tiết", "View details")}>
              <Icon name="eye" size={16} />
            </a>
            {onMotion && (
              <button type="button" className="studio-button studio-button--subtle" onClick={() => onMotion(job.imageId!, job.prompt)}>
                <Icon name="sparkles" size={14} />Tạo ảnh động
              </button>
            )}
            <ModelButton key={job.imageId} imageId={job.imageId!} initial={job.model3d} />
            <details className="chat-entry__more">
              <summary className="studio-button studio-button--subtle" aria-label={t("Thao tác khác", "More actions")} title={t("Thao tác khác", "More actions")}>
                <Icon name="more" size={18} />
              </summary>
              <div className="chat-entry__more-panel">
                <button type="button" className="studio-button studio-button--subtle" disabled={forking}
                  aria-busy={forking} onClick={() => onFork(job.id)}>
                  <Icon name="copy" size={14} />{forking ? "Đang tách…" : "Tách cuộc từ ảnh này"}
                </button>
              </div>
            </details>
          </div>
        )}
        {saved && job.videos?.map((video) => <MotionResult key={video.id} video={video} />)}
      </div>
    </li>
  );
}
