import { useState } from "react";
import ModelViewer from "../../components/model3d/ModelViewer";
import "../../components/model3d/Model3d.css";

/** Public page opened by scanning the QR code. The token stays in the URL fragment. */
export default function ArPage() {
  const token = window.location.hash.slice(1);
  const [failed, setFailed] = useState(false);
  const usable = /^[\w-]+\.[\w-]+\.[\w-]+$/.test(token) && !failed;
  return <main className="ar-page">
    <h1>Xem trong phòng</h1>
    {usable ? <>
      <p className="model-dialog__hint">Bấm "Đặt vào phòng của bạn", cho phép dùng camera rồi hướng xuống sàn hoặc mặt bàn. Nếu không thấy nút, máy chưa hỗ trợ AR nhưng vẫn xoay xem được.</p>
      <ModelViewer ar src={`/api/v1/ar/${token}/model.glb`} alt="Mô hình 3D" onError={() => setFailed(true)} />
    </> : <p role="alert">Không mở được mô hình. Liên kết có thể đã hết hạn; hãy tạo mã QR mới trên máy tính.</p>}
  </main>;
}
