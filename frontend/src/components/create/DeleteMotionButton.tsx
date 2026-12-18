import { useRef, useState } from "react";
import { api } from "../../services/api";
import Icon from "../ui/Icon";
import { trapDialogFocus } from "../ui/dialogFocus";
import "./DeleteMotionButton.css";

export default function DeleteMotionButton({ videoId, onDeleted, hasVariants = false }: {
  videoId: string; onDeleted: () => void; hasVariants?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function remove() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await api("/video-experiment/" + encodeURIComponent(videoId), { method: "DELETE" });
      dialog.current?.close();
      window.dispatchEvent(new CustomEvent("flux-video-deleted", { detail: videoId }));
      onDeleted();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Không xóa được ảnh động.");
    } finally { setBusy(false); }
  }
  return <>
    <button type="button" className="studio-button studio-button--subtle" aria-label="Xóa ảnh động" title="Xóa ảnh động"
      onClick={() => { setError(""); dialog.current?.showModal(); }}><Icon name="trash" size={16} /></button>
    <dialog ref={dialog} className="delete-motion-dialog" aria-label="Xác nhận xóa ảnh động"
      onKeyDown={trapDialogFocus} onCancel={event => { if (busy) event.preventDefault(); }}>
      <h2>Xóa ảnh động?</h2>
      <p>{hasVariants ? "Video này và các bản âm thanh tạo từ video sẽ bị xóa vĩnh viễn." : "Bản video này sẽ bị xóa vĩnh viễn."} Ảnh gốc vẫn được giữ.</p>
      {error && <p role="alert" className="delete-motion-dialog__error">{error}</p>}
      <div className="delete-motion-dialog__actions">
        <button type="button" className="studio-button studio-button--subtle" autoFocus disabled={busy} onClick={() => dialog.current?.close()}>Hủy</button>
        <button type="button" className="studio-button delete-motion-dialog__confirm" disabled={busy} onClick={() => void remove()}>{busy ? "Đang xóa…" : "Xóa ảnh động"}</button>
      </div>
    </dialog>
  </>;
}
