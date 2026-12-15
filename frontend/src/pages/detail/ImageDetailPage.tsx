import { useLanguage } from "../../services/language";
import { useRef, useState } from "react";
import DashboardLayout from "../../layouts/DashboardLayout";
import { api } from "../../services/api";
import { useResource, type ImageRecord } from "../../services/resources";
import { imageBackHref } from "../../services/listNavigation";
import ImageFavoriteButton from "../../components/library/ImageFavoriteButton";
import PrivateImage from "../../components/library/PrivateImage";
import ImageActionDialog, { type ImageAction } from "../../components/library/ImageActionDialog";
import MotionPreview from "../../components/create/MotionPreview";
import Icon from "../../components/ui/Icon";
import ModelButton from "../../components/model3d/ModelButton";
import { trapDialogFocus } from "../../components/ui/dialogFocus";
import "./ImageDetailPage.css";

export default function ImageDetailPage({ imageId }: { imageId: string }) {
  const { english, t } = useLanguage();
  const { data: image, loading, error, reload } = useResource<ImageRecord>("/images/" + encodeURIComponent(imageId));
  const videos = useResource<{ items: { id: string; prompt: string; durationSeconds: number; createdAt: string; contentUrl: string }[] }>("/images/" + encodeURIComponent(imageId) + "/videos");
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
      {loading && !image ? <p role="status">{t("Đang tải hình ảnh…", "Loading image…")}</p> : error ? (
        <section className="detail-state" role="alert">
          <h1>{t("Không mở được hình ảnh", "Could not open image")}</h1><p>{error}</p>
          <button className="studio-button studio-button--subtle" onClick={reload}>{t("Thử lại", "Try again")}</button>
        </section>
      ) : image && <div className="detail-layout">
        <div className="detail-main-column">
        <section className="detail-art-panel">
          <div className="detail-art-heading"><div><span className="section-eyebrow">{t("TÁC PHẨM CỦA BẠN", "YOUR ARTWORK")}</span><h2>{t("Hình ảnh", "Image")}</h2></div><button className="studio-button studio-button--subtle" onClick={() => lightbox.current?.showModal()}>{t("Phóng to ảnh", "Enlarge image")}</button></div>
          <PrivateImage key={image.contentUrl} src={image.contentUrl} title={english ? image.titleEnglish ?? image.title : image.title} className="detail-live-art" />
        </section>
        <section className="detail-art-panel detail-prompt"><h2>{t("Mô tả gốc", "Image prompt")}</h2><p>{(english ? image.promptEnglish ?? image.prompt : image.prompt) || t("Không có mô tả.", "No prompt available.")}</p></section>
        <section className="detail-art-panel detail-videos" aria-labelledby="saved-videos-title">
          <div className="detail-videos__header"><div><span className="section-eyebrow">CHUYỂN ĐỘNG</span><h2 id="saved-videos-title">{t("Ảnh động từ ảnh này", "Animated versions")}</h2><p>Xem lại những chuyển động đã tạo từ tác phẩm của bạn.</p></div><button type="button" className="studio-button studio-button--subtle" onClick={() => setShowMotion(true)}>{t("Tạo ảnh động", "Animate image")}</button></div>
          {videos.loading && <p role="status">{t("Đang tải ảnh động…", "Loading animations…")}</p>}
          {videos.error && <div className="detail-videos__state" role="alert"><p>Không tải được ảnh động. {videos.error}</p><button type="button" className="studio-button studio-button--subtle" onClick={videos.reload}>{t("Thử lại", "Try again")}</button></div>}
          {!videos.loading && !videos.error && !videos.data?.items.length && <div className="detail-videos__state"><Icon name="sparkles" size={22} /><p>Chưa có ảnh động nào từ ảnh này. Hãy bắt đầu bằng cách mô tả chuyển động bạn muốn.</p></div>}
          {videos.data?.items.map(video => <article className="detail-video" key={video.id}>
            <video controls playsInline preload="metadata" src={video.contentUrl} aria-label="Ảnh động đã tạo" />
            <div><p><strong>Mô tả chuyển động</strong></p><p>{video.prompt}</p><p>{video.durationSeconds.toLocaleString("vi-VN")} giây · {new Date(video.createdAt).toLocaleString("vi-VN")}</p><a className="studio-button studio-button--subtle" href={video.contentUrl} download="flux-motion.mp4">Tải ảnh động</a></div>
          </article>)}
        </section>
        </div>
        <aside className="detail-info-panel">
          <span className="section-eyebrow">CHI TIẾT TÁC PHẨM</span>
          <h1>{english ? image.titleEnglish ?? image.title : image.title}</h1>
          <p className="detail-date">Đã tạo {new Date(image.createdAt).toLocaleString("vi-VN")}</p>
          <dl className="detail-meta"><div className="detail-meta__item"><dt>Kích thước</dt><dd>{image.width} × {image.height}</dd></div><div className="detail-meta__item"><dt>Định dạng · Dung lượng</dt><dd>{image.format.toUpperCase()} · {(image.bytes / 1024).toFixed(0)} KB</dd></div><div className="detail-meta__item detail-meta__item--wide"><dt>Model</dt><dd>{image.model || "Không có thông tin"}</dd></div></dl>
          {favoriteError && <p role="alert">{favoriteError}</p>}
          <div className="detail-actions">
            <ImageFavoriteButton key={image.id} image={image} onChange={reload} onError={setFavoriteError} />
            <a className="studio-button studio-button--primary" href={image.downloadUrl}>Tải ảnh</a>
            <button className="studio-button studio-button--subtle" type="button" onClick={() => setShowMotion(true)}>{t("Tạo ảnh động", "Animate image")}</button>
            <ModelButton key={image.id} imageId={image.id} initial={image.model3d} />
            <div className="detail-actions__secondary">
            <a className="studio-button studio-button--subtle" href={"/app/history?job=" + encodeURIComponent(image.generationId)}>Xem lần tạo ảnh</a>
            <button className="studio-button studio-button--subtle" onClick={async () => {
              try { await navigator.clipboard.writeText(image.prompt ?? ""); setMessage("Đã sao chép mô tả."); }
              catch { setMessage("Hãy chọn và sao chép mô tả thủ công."); }
            }}>{t("Sao chép mô tả", "Copy prompt")}</button>
            <a className="studio-button studio-button--subtle" href={"/app/create?prompt=" + encodeURIComponent(image.prompt ?? "")}>{t("Dùng lại mô tả", "Reuse prompt")}</a>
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
      {image && <PrivateImage key={image.contentUrl} src={image.contentUrl} title={english ? image.titleEnglish ?? image.title : image.title} className="detail-live-art" />}
    </dialog>
  </DashboardLayout>;
}
