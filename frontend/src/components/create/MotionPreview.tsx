import { useEffect, useRef, useState } from "react";
import Icon from "../ui/Icon";
import MotionSoundOptions from "./MotionSoundOptions";
import { useMotionJob } from "../../hooks/useMotionJob";
import { pollVideo, videoContentUrl } from "../../services/videos";
import "../../pages/create/CreateImagePage.css";

export default function MotionPreview({ imageId, onClose }: { imageId: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const motionInput = useRef<HTMLTextAreaElement>(null);
  const job = useMotionJob(imageId);
  const { prompt: motionPrompt, setPrompt: setMotionPrompt, duration: durationSeconds, setDuration: setDurationSeconds, suggesting } = job;
  const [polling, setPolling] = useState(false);
  const aiBusy = job.submitting || polling;
  const [addingSound, setAddingSound] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  useEffect(() => {
    if (!aiBusy) return;
    const started = Date.now(); setElapsedSeconds(0);
    const timer = window.setInterval(() => setElapsedSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [aiBusy]);
  const [aiVideoUrl, setAiVideoUrl] = useState("");
  const [videoSaved, setVideoSaved] = useState(false);
  const aiError = job.error;
  const abort = useRef(new AbortController());
  useEffect(() => () => { if (aiVideoUrl) URL.revokeObjectURL(aiVideoUrl); }, [aiVideoUrl]);
  const suggestMotion = async () => {
    if (await job.suggest()) requestAnimationFrame(() => motionInput.current?.focus());
  };
  const generateAi = async () => {
    setAiVideoUrl("");
    setAddingSound(false);
    const id = await job.submit();
    if (!id) return;
    setPolling(true);
    try {
      const state = await pollVideo(id, abort.current.signal, state => setAddingSound(state.stage === "sound"));
      if (abort.current.signal.aborted) return;
      if (state.status === "succeeded" || state.status === "temporary") {
        const response = await fetch(videoContentUrl(state.contentId ?? id), { credentials: "include", signal: abort.current.signal });
        if (!response.ok) throw new Error("Không tải được video. Hãy thử tải lại trước khi tạo video mới.");
        setAiVideoUrl(URL.createObjectURL(await response.blob()));
        setVideoSaved(state.status === "succeeded");
        if (state.message) job.setError(state.message);
      } else job.setError(state.message || "Không tạo được video.");
    } catch (reason) {
      if (!abort.current.signal.aborted) job.setError(reason instanceof Error ? reason.message : "Không thể tạo video.");
    } finally { if (!abort.current.signal.aborted) setPolling(false); }
  };

  useEffect(() => {
    const controller = new AbortController();
    abort.current = controller;
    dialog.current?.showModal();
    return () => controller.abort();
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
        <div><span className="motion-studio__step">01 / CHUYỂN ĐỘNG</span><h3 id="ai-video-title">Bạn muốn ảnh chuyển động thế nào?</h3><p>Nhập mô tả hoặc để Gemini gợi ý một hành động chính theo ảnh và thời lượng.</p></div>
        <div className="motion-ai__field">
          <label htmlFor="motion-prompt">Mô tả chuyển động</label>
          <textarea ref={motionInput} id="motion-prompt" value={motionPrompt} maxLength={1000} disabled={aiBusy || suggesting} onChange={event => setMotionPrompt(event.target.value)} placeholder="Ví dụ: tóc bay nhẹ, cô gái chớp mắt, mặt nước gợn sóng." rows={5} />
          <span>{motionPrompt.length}/1000 ký tự</span>
        </div>
        <button type="button" className="studio-button studio-button--subtle" onClick={() => void suggestMotion()} disabled={suggesting || aiBusy}>{job.suggestionKind === "motion" ? "Đang gợi ý…" : "Gợi ý chuyển động"}</button>
        <small className="motion-ai__hint">Gợi ý sẽ thay nội dung hiện có. Bạn có thể chỉnh sửa trước khi tạo.</small>
        {job.suggestionKind === "motion" && <p role="status">Đang tạo gợi ý chuyển động…</p>}
        <div className="motion-ai__duration">
          <label htmlFor="motion-duration">Thời lượng ảnh động: {durationSeconds.toLocaleString("vi-VN")} giây</label>
          <input id="motion-duration" type="range" min="0.5" max="5" step="0.5" value={durationSeconds} disabled={aiBusy} onChange={event => setDurationSeconds(Number(event.target.value))} />
          <small>Chọn từ 0,5 đến 5 giây; thời lượng dài có thể dùng nhiều quota hơn.</small>
        </div>
        <MotionSoundOptions job={job} disabled={aiBusy || suggesting} />
        <div className="motion-studio__notice"><Icon name="info" size={16} /><p>Ảnh và mô tả được gửi tới Hugging Face để tạo ảnh động. Lượt dùng phụ thuộc quota và hàng đợi của Space.</p></div>
        <button type="button" className="studio-button studio-button--primary motion-studio__submit" onClick={() => void generateAi()} disabled={aiBusy || suggesting || !job.canSubmit}>{aiBusy ? "Đang tạo ảnh động…" : "Tạo ảnh động"} <Icon name="arrow" size={16} /></button>
        <small className="motion-studio__footnote">Ảnh động được lưu cùng ảnh gốc trong thư viện khi tạo thành công.</small>
        {aiBusy && <p role="status">{addingSound ? "Đang thêm âm thanh" : "Đang xử lý"} · Đã chờ {elapsedSeconds} giây. Thời gian gồm chờ và xử lý; vui lòng giữ trang mở.</p>}
        {aiError && <p role="alert" className="motion-studio__error">{aiError}</p>}
      </section>
    </div>
    {aiVideoUrl && <div className="motion-dialog__output"><div><span className="section-eyebrow">HOÀN TẤT</span><h3>{videoSaved ? "Ảnh động đã lưu trong thư viện" : "Ảnh động đang được lưu tạm"}</h3></div><video src={aiVideoUrl} controls playsInline /><a className="studio-button studio-button--primary" href={aiVideoUrl} download="flux-ai-motion.mp4">Tải video MP4</a></div>}
  </dialog>;
}
