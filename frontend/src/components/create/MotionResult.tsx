import { useEffect, useRef, useState } from "react";
import Icon from "../ui/Icon";
import VideoSoundForm from "../../pages/detail/VideoSoundForm";
import DeleteMotionButton from "./DeleteMotionButton";
import { api, ApiError } from "../../services/api";
import { pollVideo, retryVideo, videoContentUrl, type VideoState, type VideoSummary } from "../../services/videos";

const secondsFormat = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 1 });

/** One motion video under its source image. A `processing` video keeps reading its status. */
export default function MotionResult({ video, onVariantSaved }: { video: VideoSummary; onVariantSaved: (variant: VideoSummary) => void }) {
  const [state, setState] = useState<VideoState>({ status: video.status, message: video.message });
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [retryStartedAt, setRetryStartedAt] = useState<number>();
  const [elapsed, setElapsed] = useState(0);
  const [deleted, setDeleted] = useState(false);
  const player = useRef<HTMLVideoElement>(null);
  const variantSaved = useRef(onVariantSaved);
  variantSaved.current = onVariantSaved;
  const [soundOptions, setSoundOptions] = useState<{ soundEnabled?: boolean; recordedSoundEnabled?: boolean }>();
  const processing = state.status === "processing";
  useEffect(() => {
    const onDelete = (event: Event) => {
      const id = (event as CustomEvent<string>).detail;
      if (id === video.id || id === video.sourceVideoId) setDeleted(true);
    };
    window.addEventListener("flux-video-deleted", onDelete);
    return () => window.removeEventListener("flux-video-deleted", onDelete);
  }, [video.id, video.sourceVideoId]);
  useEffect(() => {
    if (state.status !== "succeeded") return;
    const controller = new AbortController();
    void api<{ soundEnabled?: boolean; recordedSoundEnabled?: boolean }>(
      "/images/" + encodeURIComponent(video.imageId) + "/videos", { signal: controller.signal },
    ).then(result => { if (!controller.signal.aborted) setSoundOptions(result); }).catch(() => undefined);
    return () => controller.abort();
  }, [video.imageId, state.status]);

  useEffect(() => {
    setState({ status: video.status, message: video.message });
  }, [video.status, video.message]);

  useEffect(() => {
    if (!processing) return;
    const controller = new AbortController();
    void pollVideo(video.id, controller.signal, setState).then((next) => {
      if (controller.signal.aborted) return;
      if (next.status === "succeeded" && next.contentId && next.contentId !== video.id) {
        variantSaved.current({ ...video, id: next.contentId, sourceVideoId: video.id,
          status: "succeeded", contentUrl: videoContentUrl(next.contentId), message: undefined });
      }
      setState(next);
    });
    return () => controller.abort();
  }, [processing, video]);

  async function updateJob(retry: boolean) {
    if (actionBusy) return;
    setActionBusy(true);
    setActionError("");
    try {
      const next = retry
        ? await retryVideo(video.imageId, video.id)
        : await api<VideoState>(`/video-experiment/${encodeURIComponent(video.id)}`);
      if (retry) setRetryStartedAt(Date.now());
      if (next.status === "succeeded" && next.contentId && next.contentId !== video.id) {
        variantSaved.current({ ...video, id: next.contentId, sourceVideoId: video.id,
          status: "succeeded", contentUrl: videoContentUrl(next.contentId), message: undefined });
      }
      setState(next);
    } catch (error) {
      if (retry && (!(error instanceof ApiError) || error.code === "NETWORK_ERROR" ||
        error.code === "VIDEO_RETRY_UNAVAILABLE" || error.status >= 500)) {
        setState({ status: "needs_review", message: "Chưa xác nhận được trạng thái. Hãy kiểm tra trước khi thử lại." });
      } else {
        setActionError(error instanceof Error ? error.message : "Không thể kiểm tra trạng thái lúc này.");
      }
    } finally {
      setActionBusy(false);
    }
  }

  useEffect(() => {
    if (!processing) return;
    const started = retryStartedAt ?? (Date.parse(video.createdAt) || Date.now());
    const tick = () => setElapsed(Math.max(0, Math.floor((Date.now() - started) / 1000)));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [processing, retryStartedAt, video.createdAt]);

  // A `temporary` video failed to save but stays downloadable from the server for 30 minutes.
  const temporary = state.status === "temporary";
  const url = state.status === "succeeded" || temporary ? videoContentUrl(video.id) : null;
  const label = `${video.sourceVideoId ? "Bản có tiếng" : "Ảnh động gốc"} · ${secondsFormat.format(video.durationSeconds)} giây`;
  if (deleted) return null;
  return (
    <figure className={`chat-motion chat-motion--${state.status}`}>
      {url ? (
        <video ref={player} className="chat-motion__video" src={url} controls playsInline preload="metadata" aria-label={label} />
      ) : (
        <div className="chat-motion__placeholder" role="status">
          {processing ? (
            <><span className="create-spinner chat-entry__spinner" aria-hidden="true" />
              <strong>{state.stage === "sound" || video.sourceVideoId ? "Đang thêm âm thanh" : "Đang tạo ảnh động"}</strong><span>Đã chờ {elapsed} giây. Hãy giữ trang mở; không cần gửi lại.</span></>
          ) : (
            <><Icon name="info" size={18} />
              <strong>{video.sourceVideoId ? "Bản âm thanh cần kiểm tra" : state.status === "failed" ? "Không tạo được ảnh động" : "Ảnh động cần kiểm tra"}</strong>
              <span>{state.message ?? (state.status === "failed"
                ? "Yêu cầu không hoàn tất."
                : "Chưa xác định được kết quả. Không tự động tạo lại; kiểm tra quota trước khi thử lại.")}</span></>
          )}
          {!video.sourceVideoId && (state.status === "failed" || state.status === "needs_review") && (
            <button type="button" className="studio-button studio-button--subtle" disabled={actionBusy}
              onClick={() => void updateJob(state.status === "failed")}>
              {actionBusy ? "Đang xử lý…" : state.status === "failed" ? "Thử lại" : "Kiểm tra trạng thái"}
            </button>
          )}
          {actionError && <span role="alert">{actionError}</span>}
        </div>
      )}
      {(temporary || (url && state.message)) && <p className="chat-motion__warning" role="alert"><Icon name="info" size={14} />
        {state.message ?? "Ảnh động chưa xác nhận lưu được. Hãy tải về trong 30 phút."}</p>}
      <figcaption className="chat-motion__caption">
        <span className="chat-motion__badge"><Icon name="sparkles" size={12} />{label}</span>
        <span className="chat-motion__prompt" title={video.prompt}>{video.prompt}</span>
        {url && <a className="studio-button studio-button--subtle chat-motion__download" href={url} download="flux-motion.mp4">
          <Icon name="arrow" size={14} />Tải MP4</a>}
        {!processing && !actionBusy && <DeleteMotionButton videoId={video.id}
          hasVariants={!video.sourceVideoId} onDeleted={() => setDeleted(true)} />}
      </figcaption>
      {state.status === "succeeded" && !video.sourceVideoId && (soundOptions?.soundEnabled || soundOptions?.recordedSoundEnabled) &&
        <VideoSoundForm videoId={video.id} imageId={video.imageId} motionPrompt={video.prompt}
          durationSeconds={video.durationSeconds} player={player} canGenerate={Boolean(soundOptions.soundEnabled)}
          onSaved={id => onVariantSaved({ ...video, id, sourceVideoId: video.id, status: "succeeded",
            contentUrl: videoContentUrl(id), message: undefined })} />}
    </figure>
  );
}
