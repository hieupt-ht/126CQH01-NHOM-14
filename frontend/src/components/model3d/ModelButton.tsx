import { useEffect, useState } from "react";
import Icon from "../ui/Icon";
import { getModel, type ModelState } from "../../services/models3d";
import ModelDialog from "./ModelDialog";
import "./Model3d.css";

type Status = ModelState["status"];
const POLL_MS = 5000;
const labels: Record<Status, string> = {
  none: "Tạo 3D",
  processing: "Đang dựng 3D…",
  succeeded: "Xem 3D",
  failed: "Tạo 3D lại",
};

/** One button per image that shows where its 3D model stands, even while the dialog is closed. */
export default function ModelButton({ imageId, initial = "none" }: { imageId: string; initial?: Status }) {
  const [status, setStatus] = useState<Status>(initial);
  const [open, setOpen] = useState(false);
  // Set only when this page saw the generation finish, so old models do not announce themselves.
  const [notice, setNotice] = useState("");

  const update = (next: Status) => {
    if (next === status) return;
    if (status === "processing" && next === "succeeded") setNotice("Đã tạo xong mô hình 3D. Bấm “Xem 3D” để xoay xem và đặt vào phòng.");
    else if (status === "processing" && next === "failed") setNotice("Tạo 3D không thành công. Bấm nút để xem lý do.");
    else setNotice("");
    setStatus(next);
  };

  useEffect(() => {
    if (status !== "processing" || open) return;
    const controller = new AbortController();
    // Reads the status only; a failed read is retried on the next tick.
    const timer = window.setInterval(() => {
      void getModel(imageId, controller.signal).then((model) => { if (!controller.signal.aborted) update(model.status); }, () => undefined);
    }, POLL_MS);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [imageId, status, open]);

  return <>
    <button type="button" className={"studio-button " + (status === "succeeded" ? "studio-button--primary" : "studio-button--subtle")}
      onClick={() => { setOpen(true); setNotice(""); }}>
      <Icon name={status === "succeeded" ? "eye" : "sparkles"} size={14} />{labels[status]}
    </button>
    {notice && <p className="model-notice" role="status">{notice}</p>}
    {open && <ModelDialog imageId={imageId} onState={update} onClose={() => setOpen(false)} />}
  </>;
}
