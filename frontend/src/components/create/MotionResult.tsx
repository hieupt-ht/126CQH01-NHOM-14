import { useEffect, useState } from "react";
import Icon from "../ui/Icon";
import { pollVideo, videoContentUrl, type VideoSummary } from "../../services/videos";

const secondsFormat = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 1 });

/** One motion video under its source image. A `processing` video keeps reading its status. */
export default function MotionResult({ video }: { video: VideoSummary }) {
  const [state, setState] = useState<{ status: string; message?: string }>({ status: video.status });
  const [elapsed, setElapsed] = useState(0);
  const processing = state.status === "processing";

  useEffect(() => {
    if (video.status !== "processing") { setState({ status: video.status }); return; }
    const controller = new AbortController();
    void pollVideo(video.id, controller.signal).then((next) => {
      if (!controller.signal.aborted) setState(next);
    });
    return () => controller.abort();
  }, [video.id, video.status]);

  useEffect(() => {
    if (!processing) return;
    const started = Date.parse(video.createdAt) || Date.now();
    const tick = () => setElapsed(Math.max(0, Math.floor((Date.now() - started) / 1000)));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [processing, video.createdAt]);

  // A `temporary` video failed to save but stays downloadable from the server for 30 minutes.
  const temporary = state.status === "temporary";
  const url = state.status === "succeeded" ? video.contentUrl ?? videoContentUrl(video.id) : temporary ? videoContentUrl(video.id) : null;
  const label = `Ảnh động ${secondsFormat.format(video.durationSeconds)} giây`;
  return (
    <figure className={`chat-motion chat-motion--${state.status}`}>
      {url ? (
        <video className="chat-motion__video" src={url} controls playsInline preload="metadata" aria-label={label} />
      ) : (
        <div className="chat-motion__placeholder" role="status">
          {processing ? (
            <><span className="create-spinner chat-entry__spinner" aria-hidden="true" />
              <strong>Đang tạo ảnh động</strong><span>Đã chờ {elapsed} giây. Hãy giữ trang mở; không cần gửi lại.</span></>
          ) : (
            <><Icon name="info" size={18} />
              <strong>{state.status === "failed" ? "Không tạo được ảnh động" : "Ảnh động cần kiểm tra"}</strong>
              <span>{state.message ?? (state.status === "failed"
                ? "Yêu cầu không hoàn tất."
                : "Chưa xác định được kết quả. Không tự động tạo lại; kiểm tra quota trước khi thử lại.")}</span></>
          )}
        </div>
      )}
      {temporary && <p className="chat-motion__warning" role="alert"><Icon name="info" size={14} />
        {state.message ?? "Ảnh động chưa xác nhận lưu được. Hãy tải về trong 30 phút."}</p>}
      <figcaption className="chat-motion__caption">
        <span className="chat-motion__badge"><Icon name="sparkles" size={12} />{label}</span>
        <span className="chat-motion__prompt" title={video.prompt}>{video.prompt}</span>
        {url && <a className="studio-button studio-button--subtle chat-motion__download" href={url} download="flux-motion.mp4">
          <Icon name="arrow" size={14} />Tải MP4</a>}
      </figcaption>
    </figure>
  );
}
