import { lazy, Suspense, useState } from "react";
import ModelViewer from "../../components/model3d/ModelViewer";
import "../../components/model3d/Model3d.css";

const ImageTargetCamera = lazy(() => import("./ImageTargetCamera"));
const MODEL_LINK_ERROR = "Không mở được mô hình. Liên kết có thể đã hết hạn; hãy tạo mã QR mới.";

export default function ArPage() {
  const token = window.location.hash.slice(1);
  const [failed, setFailed] = useState(false);
  const [cameraMode, setCameraMode] = useState(false);
  const usable = /^[\w-]+\.[\w-]+\.[\w-]+$/.test(token);
  const src = `/api/v1/ar/${token}/model.glb`;

  return <main className="ar-page">
    <h1>Xem mô hình 3D</h1>
    {usable ? <>
      <div className="model-dialog__actions">
        <button type="button" className="studio-button studio-button--subtle"
          aria-pressed={!cameraMode} onClick={() => { setFailed(false); setCameraMode(false); }}>Xem 3D / Đặt vào phòng</button>
        <button type="button" className="studio-button studio-button--subtle"
          aria-pressed={cameraMode} onClick={() => setCameraMode(true)}>Xem qua camera bằng ảnh mốc</button>
      </div>
      {cameraMode ? <Suspense fallback={<p role="status">Đang tải chế độ camera…</p>}>
        <ImageTargetCamera src={src} />
      </Suspense> : failed ? <p role="alert">{MODEL_LINK_ERROR}</p> : <>
        <p className="model-dialog__hint">
          Kéo để xoay mô hình. Nếu máy hỗ trợ AR, bấm “Đặt vào phòng của bạn” để đặt mô hình trên sàn hoặc mặt bàn.
        </p>
        <ModelViewer ar src={src} alt="Mô hình 3D" onError={() => setFailed(true)} />
      </>}
    </> : <p role="alert">{MODEL_LINK_ERROR}</p>}
  </main>;
}
