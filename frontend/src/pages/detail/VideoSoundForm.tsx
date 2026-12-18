import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, ApiError } from "../../services/api";

export default function VideoSoundForm({ videoId, onSaved }: { videoId: string; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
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
          setJobId(""); setBusy(false); setOpen(false); complete.current();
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
    const text = prompt.trim();
    if (busy || !text) return;
    if (idempotency.current.prompt !== text) idempotency.current = { prompt: text, key: crypto.randomUUID() };
    setBusy(true);
    setMessage("Đang tạo hiệu ứng âm thanh…");
    try {
      const result = await api<{ id: string }>("/video-experiment/" + videoId + "/sound", {
        method: "POST", headers: { "Idempotency-Key": idempotency.current.key }, body: JSON.stringify({ prompt: text }),
      });
      setJobId(result.id);
    } catch (error) {
      setBusy(false);
      setMessage(error instanceof ApiError ? error.message : "Không thể gửi yêu cầu âm thanh.");
    }
  }
  return <div>
    {!open ? <button type="button" className="studio-button studio-button--subtle" onClick={() => setOpen(true)}>Thêm âm thanh</button> :
      <form onSubmit={submit}>
        <label>Mô tả hiệu ứng âm thanh
          <input required maxLength={500} placeholder="Ví dụ: Tiếng mưa nhẹ và gió xa" value={prompt} disabled={busy}
            onChange={event => setPrompt(event.target.value)} />
        </label>
        <button type="submit" className="studio-button studio-button--primary" disabled={busy}>Tạo bản có tiếng</button>
        <button type="button" className="studio-button studio-button--subtle" disabled={busy} onClick={() => setOpen(false)}>Đóng</button>
      </form>}
    {message && open && <p role="status">{message}</p>}
  </div>;
}
