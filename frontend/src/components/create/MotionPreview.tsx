import { useEffect, useRef, useState } from "react";
import Icon from "../ui/Icon";
import { api, ApiError } from "../../services/api";
import "../../pages/create/CreateImagePage.css";

export default function MotionPreview({ imageId, onClose }: { imageId: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancellation = useRef(false);
  const [motionPrompt, setMotionPrompt] = useState("");
  const motionInput = useRef<HTMLTextAreaElement>(null);
  const [suggesting, setSuggesting] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [durationSeconds, setDurationSeconds] = useState(3.5);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  useEffect(() => {
    if (!aiBusy) return;
    const started = Date.now(); setElapsedSeconds(0);
    const timer = window.setInterval(() => setElapsedSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [aiBusy]);
  const [aiError, setAiError] = useState("");
  const [aiVideoUrl, setAiVideoUrl] = useState("");
  const [videoSaved, setVideoSaved] = useState(false);
  useEffect(() => () => { if (aiVideoUrl) URL.revokeObjectURL(aiVideoUrl); }, [aiVideoUrl]);
  const suggestMotion = async () => {
    if (suggesting || aiBusy) return;
    setSuggesting(true); setAiError("");
    const timeout = AbortSignal.timeout(50_000);
    try {
      const result = await api<{ suggestion: string }>(`/images/${encodeURIComponent(imageId)}/motion-suggestion`, { method: "POST", body: "{}", signal: timeout });
      if (!cancellation.current) { setMotionPrompt(result.suggestion); requestAnimationFrame(() => motionInput.current?.focus()); }
    } catch (reason) {
      if (!cancellation.current) setAiError(timeout.aborted ? "Gợi ý đang mất quá nhiều thời gian. Bạn có thể tự nhập mô tả chuyển động hoặc thử lại sau." : reason instanceof Error ? reason.message : "Không lấy được gợi ý chuyển động.");
    } finally { if (!cancellation.current) setSuggesting(false); }
  };
  const generateAi = async () => {
    if (!motionPrompt.trim() || aiBusy) return;
    setAiBusy(true); setAiError(""); setAiVideoUrl("");
    try {
      const job = await api<{ id: string; status: string }>(`/images/${encodeURIComponent(imageId)}/video-experiment`, {
        method: "POST", headers: { "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ prompt: motionPrompt.trim(), durationSeconds }),
      });
      for (let attempt = 0; attempt < 180 && !cancellation.current; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 2000));
        const state = await api<{ status: string; message?: string }>(`/video-experiment/${job.id}`);
        if (state.status === "succeeded" || state.status === "temporary") {
          const response = await fetch(`/api/v1/video-experiment/${job.id}/content`, { credentials: "include" });
          if (!response.ok) throw new Error("Không tải được video. Hãy thử tải lại trước khi tạo video mới.");
          const url = URL.createObjectURL(await response.blob());
          if (cancellation.current) URL.revokeObjectURL(url); else { setAiVideoUrl(url); setVideoSaved(state.status === "succeeded"); if (state.status === "temporary") setAiError(state.message || "Ảnh động chỉ được lưu tạm, hãy tải về."); }
          return;
        }
        if (state.status !== "processing") throw new Error(state.message || "Không tạo được video.");
      }
      if (!cancellation.current) throw new Error("Chưa nhận được kết quả từ Hugging Face. Kiểm tra trạng thái trước khi tạo lại vì yêu cầu có thể đã sử dụng quota.");
    } catch (reason) { if (!cancellation.current) setAiError(reason instanceof ApiError && reason.code === "NETWORK_ERROR" ? "Mất kết nối khi gửi yêu cầu. Kiểm tra trạng thái trước khi tạo lại vì yêu cầu có thể đã sử dụng quota." : reason instanceof Error ? reason.message : "Không thể tạo video."); }
    finally { if (!cancellation.current) setAiBusy(false); }
  };

  useEffect(() => {
    cancellation.current = false;
    dialog.current?.showModal();
    return () => { cancellation.current = true; };
  }, []);

  return <dialog ref={dialog} className="motion-dialog" aria-labelledby="motion-title" onCancel={event => { event.preventDefault(); if (!aiBusy) onClose(); }}>
    <div className="motion-dialog__header">
      <div><span className="section-eyebrow">FLUX STUDIO / MOTION</span><h2 id="motion-title">Tạo ảnh động</h2><p>Mô tả chuyển động bạn muốn thêm vào tác phẩm.</p></div>
      <button type="button" className="motion-dialog__close" aria-label="Đóng" onClick={onClose} disabled={aiBusy}><Icon name="close" size={18} /></button>
    </div>
    <div className="motion-studio">
      <section className="motion-studio__preview" aria-label="Ảnh nguồn">
        <div className="motion-studio__preview-top"><span>ẢNH NGUỒN</span><span>FLUX STUDIO</span></div>
        <div className="motion-studio__stage"><div className="motion-studio__frame"><img className="motion-studio__art" src={`/api/v1/images/${encodeURIComponent(imageId)}/content`} alt="Ảnh nguồn dùng để tạo ảnh động" /></div></div>
      </section>
      <section className="motion-studio__controls motion-ai" aria-labelledby="ai-video-title">
        <div><span className="motion-studio__step">01 / CHUYỂN ĐỘNG</span><h3 id="ai-video-title">Bạn muốn ảnh chuyển động thế nào?</h3><p>Nhập mô tả hoặc để Gemini gợi ý dựa trên prompt tạo ảnh.</p></div>
        <div className="motion-ai__field">
          <label htmlFor="motion-prompt">Mô tả chuyển động</label>
          <textarea ref={motionInput} id="motion-prompt" value={motionPrompt} maxLength={1000} disabled={aiBusy || suggesting} onChange={event => setMotionPrompt(event.target.value)} placeholder="Ví dụ: tóc bay nhẹ, cô gái chớp mắt, mặt nước gợn sóng." rows={5} />
          <span>{motionPrompt.length}/1000 ký tự</span>
        </div>
        <button type="button" className="studio-button studio-button--subtle" onClick={() => void suggestMotion()} disabled={suggesting || aiBusy}>{suggesting ? "Đang gợi ý…" : "Gợi ý chuyển động"}</button>
        <small className="motion-ai__hint">Gợi ý sẽ thay nội dung hiện có. Bạn có thể chỉnh sửa trước khi tạo.</small>
        {suggesting && <p role="status">Đang tạo gợi ý chuyển động…</p>}
        <div className="motion-ai__duration">
          <label htmlFor="motion-duration">Thời lượng ảnh động: {durationSeconds.toLocaleString("vi-VN")} giây</label>
          <input id="motion-duration" type="range" min="0.5" max="5" step="0.5" value={durationSeconds} disabled={aiBusy} onChange={event => setDurationSeconds(Number(event.target.value))} />
          <small>Chọn từ 0,5 đến 5 giây; thời lượng dài có thể dùng nhiều quota hơn.</small>
        </div>
        <div className="motion-studio__notice"><Icon name="info" size={16} /><p>Ảnh và mô tả được gửi tới Hugging Face để tạo ảnh động. Lượt dùng phụ thuộc quota và hàng đợi của Space.</p></div>
        <button type="button" className="studio-button studio-button--primary motion-studio__submit" onClick={() => void generateAi()} disabled={aiBusy || suggesting || !motionPrompt.trim()}>{aiBusy ? "Đang tạo ảnh động…" : "Tạo ảnh động"} <Icon name="arrow" size={16} /></button>
        <small className="motion-studio__footnote">Ảnh động được lưu cùng ảnh gốc trong thư viện khi tạo thành công.</small>
        {aiBusy && <p role="status">Đang xử lý · Đã chờ {elapsedSeconds} giây. Thời gian gồm chờ và xử lý; vui lòng giữ trang mở.</p>}
        {aiError && <p role="alert" className="motion-studio__error">{aiError}</p>}
      </section>
    </div>
    {aiVideoUrl && <div className="motion-dialog__output"><div><span className="section-eyebrow">HOÀN TẤT</span><h3>{videoSaved ? "Ảnh động đã lưu trong thư viện" : "Ảnh động đang được lưu tạm"}</h3></div><video src={aiVideoUrl} controls playsInline /><a className="studio-button studio-button--primary" href={aiVideoUrl} download="flux-ai-motion.mp4">Tải video MP4</a></div>}
  </dialog>;
}
