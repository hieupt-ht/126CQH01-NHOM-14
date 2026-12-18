import { useEffect, useRef, useState, type FormEvent, type RefObject } from "react";
import { api, ApiError } from "../../services/api";
import { suggestMotion } from "../../services/videos";
import "./VideoSoundForm.css";

export default function VideoSoundForm({ videoId, imageId, motionPrompt, durationSeconds, player, canGenerate, onSaved }: {
  videoId: string; imageId: string; motionPrompt: string; durationSeconds: number;
  player: RefObject<HTMLVideoElement | null>; canGenerate: boolean; onSaved: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [scenePrompt, setScenePrompt] = useState("");
  const [musicPrompt, setMusicPrompt] = useState("");
  const [kind, setKind] = useState<"scene" | "music">("scene");
  const [startSeconds, setStartSeconds] = useState(0);
  const [volume, setVolume] = useState(20);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const recordedMeow = /^tiếng mèo kêu tự nhiên[.!]?$/iu.test(scenePrompt.trim());
  const simpleWind = /^tiếng gió nhẹ tự nhiên[.!]?$/iu.test(scenePrompt.trim());
  const localSound = kind === "scene" && (recordedMeow || simpleWind);
  const idempotency = useRef({ prompt: "", key: "" });
  const [jobId, setJobId] = useState("");
  const complete = useRef(onSaved);
  complete.current = onSaved;
  useEffect(() => {
    if (!jobId) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const until = Date.now() + 185000;
    const check = async () => {
      try {
        const result = await api<{ status: string; message?: string }>("/video-experiment/" + jobId, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (result.status === "succeeded") {
          setJobId(""); setBusy(false); setOpen(false);
          idempotency.current = { prompt: "", key: "" };
          complete.current(jobId);
        } else if (result.status === "processing" && Date.now() < until) {
          timer = setTimeout(check, 2000);
        } else {
          setJobId(""); setBusy(false); setMessage(result.message || "Chưa xác nhận được bản có tiếng. Hãy tải lại để kiểm tra.");
        }
      } catch {
        if (controller.signal.aborted) return;
        if (Date.now() < until) timer = setTimeout(check, 3000);
        else { setJobId(""); setBusy(false); setMessage("Không đọc được trạng thái. Hãy tải lại để kiểm tra."); }
      }
    };
    void check();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [jobId]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = (kind === "music" ? musicPrompt : scenePrompt).trim();
    if (busy || !text || (!canGenerate && !localSound)) return;
    const options = kind === "music" ? { kind, volume: volume / 100 } : { kind, startSeconds };
    const body = JSON.stringify({ prompt: text, options });
    if (idempotency.current.prompt !== body) idempotency.current = { prompt: body, key: crypto.randomUUID() };
    setBusy(true);
    setMessage(kind === "music" ? "Đang tạo nhạc nền…" : "Đang ghép âm thanh…");
    try {
      const result = await api<{ id: string }>("/video-experiment/" + videoId + "/sound", {
        method: "POST", headers: { "Idempotency-Key": idempotency.current.key }, body,
      });
      setJobId(result.id);
    } catch (error) {
      setBusy(false);
      setMessage(error instanceof ApiError ? error.message : "Không thể gửi yêu cầu âm thanh.");
    }
  }
  async function suggestSound(target: "scene" | "music") {
    if (busy || (target === "scene" && !motionPrompt.trim())) return;
    setBusy(true);
    setMessage(target === "music" ? "Đang gợi ý nhạc nền…" : "Đang phân tích ảnh và chuyển động…");
    try {
      const suggestion = await suggestMotion(imageId, AbortSignal.timeout(50_000), durationSeconds,
        motionPrompt.trim() || undefined, target === "music" ? musicPrompt.trim() : undefined);
      if (target === "music") setMusicPrompt(suggestion);
      else setScenePrompt(suggestion);
      setMessage("");
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Không lấy được gợi ý âm thanh.");
    } finally {
      setBusy(false);
    }
  }
  return <div className="video-sound">
    {!open ? <button type="button" className="studio-button studio-button--subtle" onClick={() => setOpen(true)}>Thêm âm thanh</button> :
      <form className="video-sound-form" onSubmit={submit}>
        <header><strong>Âm thanh video</strong><p>Chọn hiệu ứng và tạo bản MP4 mới.</p></header>
        <fieldset className="video-sound-form__choices" disabled={busy}>
          <legend>Kiểu âm thanh</legend>
          <label><input type="radio" name={`sound-${videoId}`} checked={kind === "scene"} onChange={() => setKind("scene")} />Âm thanh theo cảnh</label>
          <label><input type="radio" name={`sound-${videoId}`} checked={kind === "music"} disabled={!canGenerate} onChange={() => {
            setKind("music");
            if (!musicPrompt.trim()) void suggestSound("music");
          }} />Nhạc nền không lời</label>
        </fieldset>
        {kind === "scene" ? <>
          <label>Mô tả hiệu ứng âm thanh
            <textarea rows={2} required maxLength={500} placeholder="Ví dụ: Tiếng gió nhẹ tự nhiên" value={scenePrompt} disabled={busy}
              onChange={event => setScenePrompt(event.target.value)} />
          </label>
          <button type="button" className="studio-button studio-button--subtle" disabled={busy || !motionPrompt.trim()}
            onClick={() => void suggestSound("scene")}>Gợi ý âm thanh theo cảnh</button>
          {recordedMeow && <small>Sử dụng bản thu tiếng mèo thật.</small>}
          {simpleWind && <small>Sử dụng tiếng gió tổng hợp, không có giọng nói.</small>}
          {!simpleWind && /gió|wind|breeze/i.test(scenePrompt) &&
            <button type="button" className="studio-button studio-button--subtle" disabled={busy}
              onClick={() => setScenePrompt("Tiếng gió nhẹ tự nhiên")}>Dùng hiệu ứng gió không lời</button>}
          {!canGenerate && !localSound && <small>Cần cấu hình ElevenLabs để sinh các hiệu ứng âm thanh khác.</small>}
          <div className="video-sound-form__timing"><label>Bắt đầu ở giây
            <input type="number" min={0} max={6} step={0.01} required value={startSeconds}
              disabled={busy} onChange={event => setStartSeconds(Number(event.target.value))} />
          </label>
          <button type="button" className="studio-button studio-button--subtle" disabled={busy} onClick={() => {
            const video = player.current;
            if (!video) return;
            video.pause();
            const time = Number(video.currentTime.toFixed(2));
            if (!Number.isFinite(video.duration) || time >= video.duration || time > 6) {
              setMessage("Hãy chọn một mốc trước khi video kết thúc.");
              return;
            }
            setStartSeconds(time);
            setMessage("");
          }}>Lấy mốc đang xem</button></div>
        </> : <>
          <label>Không khí của nhạc nền
            <input required maxLength={500} placeholder="Ví dụ: Piano nhẹ cho cảnh thành phố về đêm"
              value={musicPrompt} disabled={busy} onChange={event => setMusicPrompt(event.target.value)} />
          </label>
          <button type="button" className="studio-button studio-button--subtle" disabled={busy}
            onClick={() => void suggestSound("music")}>{musicPrompt.trim() ? "Đổi gợi ý" : "Gợi ý nhạc nền"}</button>
          <label>Âm lượng nhạc nền {volume}%
            <input type="range" min={5} max={60} step={5} value={volume}
              disabled={busy} onChange={event => setVolume(Number(event.target.value))} />
          </label>
        </>}
        <div className="video-sound-form__actions"><button type="submit" className="studio-button studio-button--primary" disabled={busy || (!canGenerate && !localSound)}>Tạo bản có tiếng</button>
        <button type="button" className="studio-button studio-button--subtle" disabled={busy} onClick={() => setOpen(false)}>Đóng</button></div>
      </form>}
    {message && open && <p role="status">{message}</p>}
  </div>;
}
