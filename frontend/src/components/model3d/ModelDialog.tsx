import { useCallback, useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import Icon from "../ui/Icon";
import { trapDialogFocus } from "../ui/dialogFocus";
import { createModel, getModel, modelFileUrl, shareModel, type ModelState } from "../../services/models3d";
import PrivateImage from "../library/PrivateImage";
import ModelViewer from "./ModelViewer";
import "./Model3d.css";

const POLL_MS = 3000;
const errorText = (reason: unknown) => reason instanceof Error ? reason.message : "Không thể xử lý yêu cầu.";

export default function ModelDialog({ imageId, onState, onClose }: {
  imageId: string;
  onState(status: ModelState["status"]): void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [model, setModel] = useState<ModelState | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [previewUnavailable, setPreviewUnavailable] = useState(false);
  const [viewerFailed, setViewerFailed] = useState(false);
  const [share, setShare] = useState<{ url: string; qr: string; expiresAt: string } | null>(null);
  const processing = model?.status === "processing";

  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => { if (model) onState(model.status); }, [model?.status]);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const next = await getModel(imageId, signal);
      if (!signal?.aborted) { setModel(next); setError(""); }
    } catch (reason) {
      if (!signal?.aborted) setError(errorText(reason));
    }
  }, [imageId]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    // Only the status is read again; the generation request is never re-sent automatically.
    const timer = processing ? window.setInterval(() => void load(controller.signal), POLL_MS) : undefined;
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [load, processing]);

  const generate = async () => {
    setBusy(true); setError(""); setShare(null); setViewerFailed(false); setPreviewUnavailable(false);
    try { setModel(await createModel(imageId, model?.status === "succeeded")); }
    catch (reason) { setError(errorText(reason)); }
    finally { setBusy(false); }
  };

  const showInRoom = async () => {
    setBusy(true); setError("");
    try {
      const { token, expiresAt } = await shareModel(imageId);
      const url = `${window.location.origin}/ar#${token}`;
      setShare({ url, expiresAt, qr: await QRCode.toDataURL(url, { width: 240, margin: 2 }) });
    } catch (reason) { setError(errorText(reason)); }
    finally { setBusy(false); }
  };

  const hasModel = Boolean(model && model.bytes > 0);
  const retryFailed = hasModel && model?.status === "failed";
  return <dialog ref={dialog} className="model-dialog" aria-labelledby="model-title" onKeyDown={trapDialogFocus}
    onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <div className="model-dialog__header">
      <div><span className="section-eyebrow">FLUX STUDIO / 3D</span><h2 id="model-title">Mô hình 3D</h2></div>
      <button type="button" className="studio-button studio-button--subtle" autoFocus onClick={onClose}><Icon name="close" size={16} />Đóng</button>
    </div>

    {!model && !error && <p role="status">Đang kiểm tra mô hình…</p>}
    {model && <section className="model-comparison" aria-label="Đối chiếu ảnh và mô hình">
      <figure>
        <figcaption>Ảnh gốc</figcaption>
        <PrivateImage className="model-comparison__image"
          src={`/api/v1/images/${encodeURIComponent(imageId)}/content`} title="Ảnh gốc dùng để dựng mô hình" />
      </figure>
      {model.status === "succeeded" && <figure>
        <figcaption>Ảnh sau tiền xử lý</figcaption>
        {previewUnavailable
          ? <p className="model-dialog__hint">Lần dựng này chưa lưu ảnh tiền xử lý để đối chiếu.</p>
          : <img className="model-comparison__image"
            src={`/api/v1/images/${encodeURIComponent(imageId)}/model/input-preview`}
            alt="Ảnh đã qua tiền xử lý của TRELLIS" onError={() => setPreviewUnavailable(true)} />}
      </figure>}
      {hasModel && !viewerFailed && <figure className="model-comparison__viewer">
        <figcaption>{retryFailed ? "Mô hình đã lưu trước đó" : "Mô hình 3D"}</figcaption>
      <ModelViewer key={model!.bytes} src={modelFileUrl(imageId, model!.bytes)} alt="Mô hình 3D dựng từ ảnh" onError={() => setViewerFailed(true)} />
      </figure>}
    </section>}
    {hasModel && !viewerFailed && <p className="model-dialog__hint">Kéo để xoay, lăn chuột hoặc chụm hai ngón để thu phóng. Mặt khuất của vật do AI suy đoán.</p>}
    {viewerFailed && <p role="alert" className="model-dialog__error">Không hiển thị được mô hình trên trình duyệt này.</p>}

    {processing && <p role="status">Đang dựng mô hình 3D. Có thể mất vài phút; bạn đóng hộp thoại rồi mở lại sau cũng được.</p>}
    {model?.status === "failed" && model.message && <div role="alert" className="model-dialog__failure">
      <strong>{retryFailed ? "Lần tạo lại chưa thành công" : "Chưa tạo được mô hình"}</strong>
      <p>{model.message}</p>
      {retryFailed && <p>Bạn vẫn có thể xoay xem và mở mô hình đã lưu trên điện thoại.</p>}
    </div>}
    {error && <p role="alert" className="model-dialog__error">{error}</p>}
    {error && !model && <button type="button" className="studio-button studio-button--subtle" onClick={() => void load()}>Thử lại</button>}

    {model && !processing && <>
      {!hasModel && <p className="model-dialog__hint">Ảnh được gửi tới Hugging Face (máy chủ công cộng) để dựng 3D, dùng hạn mức GPU miễn phí của Hugging Face. Ảnh một vật thể, nền đơn giản cho kết quả tốt nhất.</p>}
      <div className="model-dialog__actions">
        {hasModel && <button type="button" className="studio-button studio-button--primary" disabled={busy} onClick={() => void showInRoom()}>Mở trên điện thoại</button>}
        <button type="button" className={"studio-button " + (hasModel ? "studio-button--subtle" : "studio-button--primary")} disabled={busy} onClick={() => void generate()}>
          <Icon name="sparkles" size={16} />{hasModel ? "Tạo lại · dùng lượt GPU" : "Tạo mô hình 3D"}
        </button>
      </div>
    </>}

    {share && <section className="model-dialog__share" aria-label="Mã QR xem trong phòng">
      <img src={share.qr} width={240} height={240} alt="Mã QR mở mô hình trên điện thoại" />
      <div>
        <p>Quét mã bằng điện thoại để xem 3D. Chọn đặt vào phòng nếu máy hỗ trợ AR, hoặc xem qua camera bằng ảnh mốc.</p>
        <p className="model-dialog__hint">Liên kết hết hạn lúc {new Date(share.expiresAt).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" })}. Ai có liên kết đều xem được mô hình này.</p>
        <a className="model-dialog__link" href={share.url} target="_blank" rel="noreferrer">{share.url}</a>
      </div>
    </section>}
  </dialog>;
}
