import { useRef, useState } from "react";
import DashboardLayout from "../../layouts/DashboardLayout";
import { api } from "../../services/api";
import { useResource, type ImageRecord } from "../../services/resources";
import { imageBackHref } from "../../services/listNavigation";
import ImageFavoriteButton from "../../components/library/ImageFavoriteButton";
import PrivateImage from "../../components/library/PrivateImage";
import ImageActionDialog, { type ImageAction } from "../../components/library/ImageActionDialog";
import VideoSoundForm from "./VideoSoundForm";
import DeleteMotionButton from "../../components/create/DeleteMotionButton";
import MotionPreview from "../../components/create/MotionPreview";
import Icon from "../../components/ui/Icon";
import ModelButton from "../../components/model3d/ModelButton";
import { trapDialogFocus } from "../../components/ui/dialogFocus";
import "./ImageDetailPage.css";

type SavedVideoRecord = { id: string; hasSound?: boolean; prompt: string; durationSeconds: number; createdAt: string; contentUrl: string };

function SavedVideo({ video, imageId, canGenerate, canAddSound, onSaved }: {
  video: SavedVideoRecord; imageId: string; canGenerate: boolean; canAddSound: boolean; onSaved: () => void;
}) {
  const player = useRef<HTMLVideoElement>(null);
  return <article className="detail-video">
    <video ref={player} controls playsInline preload="metadata" src={video.contentUrl} aria-label="Ảnh động đã tạo" />
    <div>
      <p><strong>{video.hasSound ? "Bản có tiếng" : "Mô tả chuyển động"}</strong></p>
      <p>{video.prompt}</p>
      <p>{video.durationSeconds.toLocaleString("vi-VN")} giây · {new Date(video.createdAt).toLocaleString("vi-VN")}</p>
      <a className="studio-button studio-button--subtle" href={video.contentUrl} download="flux-motion.mp4">Tải ảnh động</a>
      <DeleteMotionButton videoId={video.id} hasVariants={!video.hasSound} onDeleted={onSaved} />
      {canAddSound && !video.hasSound && <VideoSoundForm videoId={video.id} imageId={imageId}
        motionPrompt={video.prompt} durationSeconds={video.durationSeconds} player={player} canGenerate={canGenerate} onSaved={onSaved} />}
    </div>
  </article>;
}

export default function ImageDetailPage({ imageId }: { imageId: string }) {
  const { data: image, loading, error, reload } = useResource<ImageRecord>("/images/" + encodeURIComponent(imageId));
  const videos = useResource<{ soundEnabled?: boolean; recordedSoundEnabled?: boolean; items: SavedVideoRecord[] }>("/images/" + encodeURIComponent(imageId) + "/videos");
  const [action, setAction] = useState<ImageAction | null>(null);
  const [showMotion, setShowMotion] = useState(false);
  const [favoriteError, setFavoriteError] = useState("");
  const [message, setMessage] = useState("");
  const lightbox = useRef<HTMLDialogElement>(null);
  const backHref = imageBackHref(window.location.search);
  const historyBack = backHref.split("?")[0] === "/app/history";
  return <DashboardLayout search="" onSearch={() => undefined} favoritesOnly={false}
    onFavorites={() => undefined} activeItem={historyBack ? "history" : "library"} showSearch={false}>
    <div className="detail-page">
      <nav className="detail-breadcrumb" aria-label="Điều hướng chi tiết">
        <a className="studio-button studio-button--subtle detail-back" href={backHref}><Icon name="arrow" size={18} />{historyBack ? "Quay lại lịch sử" : "Quay lại thư viện"}</a>
        <span aria-hidden="true">/</span><span>Chi tiết ảnh</span>
      </nav>
      {loading && !image ? <p role="status">Đang tải hình ảnh…</p> : error ? (
        <section className="detail-state" role="alert">
          <h1>Không mở được hình ảnh</h1><p>{error}</p>
          <button className="studio-button studio-button--subtle" onClick={reload}>Thử lại</button>
        </section>
      ) : image && <div className="detail-layout">
        <div className="detail-main-column">
        <section className="detail-art-panel">
          <div className="detail-art-heading"><div><span className="section-eyebrow">TÁC PHẨM CỦA BẠN</span><h2>Hình ảnh</h2></div><button className="studio-button studio-button--subtle" onClick={() => lightbox.current?.showModal()}>Phóng to ảnh</button></div>
          <PrivateImage key={image.contentUrl} src={image.contentUrl} title={image.title} className="detail-live-art" />
        </section>
        <section className="detail-art-panel detail-prompt"><h2>Mô tả gốc</h2><p>{image.prompt || "Không có mô tả."}</p></section>
        <section className="detail-art-panel detail-videos" aria-labelledby="saved-videos-title">
          <div className="detail-videos__header"><div><span className="section-eyebrow">CHUYỂN ĐỘNG</span><h2 id="saved-videos-title">Ảnh động từ ảnh này</h2><p>Xem lại những chuyển động đã tạo từ tác phẩm của bạn.</p></div><button type="button" className="studio-button studio-button--subtle" onClick={() => setShowMotion(true)}>Tạo ảnh động</button></div>
          {videos.loading && <p role="status">Đang tải ảnh động…</p>}
          {videos.error && <div className="detail-videos__state" role="alert"><p>Không tải được ảnh động. {videos.error}</p><button type="button" className="studio-button studio-button--subtle" onClick={videos.reload}>Thử lại</button></div>}
          {!videos.loading && !videos.error && !videos.data?.items.length && <div className="detail-videos__state"><Icon name="sparkles" size={22} /><p>Chưa có ảnh động nào từ ảnh này. Hãy bắt đầu bằng cách mô tả chuyển động bạn muốn.</p></div>}
          {videos.data?.items.map(video => <SavedVideo key={video.id} video={video} imageId={imageId}
            canGenerate={Boolean(videos.data?.soundEnabled)}
            canAddSound={Boolean(videos.data?.soundEnabled || videos.data?.recordedSoundEnabled)}
            onSaved={videos.reload} />)}
        </section>
        </div>
        <aside className="detail-info-panel">
          <span className="section-eyebrow">CHI TIẾT TÁC PHẨM</span>
          <h1>{image.title}</h1>
          <p className="detail-date">Đã tạo {new Date(image.createdAt).toLocaleString("vi-VN")}</p>
          <dl className="detail-meta"><div className="detail-meta__item"><dt>Kích thước</dt><dd>{image.width} × {image.height}</dd></div><div className="detail-meta__item"><dt>Định dạng · Dung lượng</dt><dd>{image.format.toUpperCase()} · {(image.bytes / 1024).toFixed(0)} KB</dd></div><div className="detail-meta__item detail-meta__item--wide"><dt>Model</dt><dd>{image.model || "Không có thông tin"}</dd></div></dl>
          {favoriteError && <p role="alert">{favoriteError}</p>}
          <div className="detail-actions">
            <ImageFavoriteButton key={image.id} image={image} onChange={reload} onError={setFavoriteError} />
            <a className="studio-button studio-button--primary" href={image.downloadUrl}>Tải ảnh</a>
            <button className="studio-button studio-button--subtle" type="button" onClick={() => setShowMotion(true)}>Tạo ảnh động</button>
            <ModelButton key={image.id} imageId={image.id} initial={image.model3d} />
            <div className="detail-actions__secondary">
            <a className="studio-button studio-button--subtle" href={"/app/history?job=" + encodeURIComponent(image.generationId)}>Xem lần tạo ảnh</a>
            <button className="studio-button studio-button--subtle" onClick={async () => {
              try { await navigator.clipboard.writeText(image.prompt ?? ""); setMessage("Đã sao chép mô tả."); }
              catch { setMessage("Hãy chọn và sao chép mô tả thủ công."); }
            }}>Sao chép mô tả</button>
            <a className="studio-button studio-button--subtle" href={"/app/create?prompt=" + encodeURIComponent(image.prompt ?? "")}>Dùng lại mô tả</a>
            <button className="studio-button studio-button--subtle" onClick={() => setAction("rename")}>Đổi tên</button>
            <button className="studio-button detail-button--danger" onClick={() => setAction("delete")}>Xóa ảnh</button>
            </div>
          </div>
        </aside>
      </div>}
      {message && <p className="detail-toast" role="status">{message}</p>}
    </div>
    {showMotion && image && <MotionPreview imageId={image.id} onClose={() => { setShowMotion(false); videos.reload(); }} />}
    {action && image && <ImageActionDialog image={image} action={action} onClose={() => setAction(null)}
      onSave={async (title) => {
        await api("/images/" + image.id, {
          method: action === "delete" ? "DELETE" : "PATCH",
          ...(action === "rename" ? { body: JSON.stringify({ title }) } : {}),
        });
        if (action === "delete") {
          const destination = new URL(backHref, window.location.origin);
          destination.searchParams.set("notice", "deleted");
          window.location.assign(destination.pathname + destination.search);
        } else {
          setMessage("Đã lưu tên ảnh.");
          reload();
        }
      }} />}
    <dialog ref={lightbox} className="detail-dialog detail-dialog--lightbox" aria-label="Ảnh phóng to" tabIndex={-1} onKeyDown={trapDialogFocus}>
      <button className="studio-button studio-button--subtle" autoFocus onClick={() => lightbox.current?.close()}>Đóng ảnh</button>
      {image && <PrivateImage key={image.contentUrl} src={image.contentUrl} title={image.title} className="detail-live-art" />}
    </dialog>
  </DashboardLayout>;
}
