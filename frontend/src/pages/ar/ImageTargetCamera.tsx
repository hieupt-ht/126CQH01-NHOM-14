import { useEffect, useRef, useState, type TouchEvent } from "react";

import type { ModelControls } from "./imageTracking";

type CameraPhase = "loading" | "idle" | "preparing" | "opening" | "framing" | "searching" | "tracking";
const MIN_ZOOM = 50;
const MAX_ZOOM = 200;
const MODEL_TIMEOUT_MS = 120_000;
const TARGET_TIMEOUT_MS = 30_000;

const messages: Record<CameraPhase, string> = {
  idle: "",
  loading: "Đang kiểm tra liên kết và tải mô hình 3D…",
  preparing: "Đang phân tích ảnh mốc…",
  opening: "Đang chờ camera. Hãy cấp quyền nếu trình duyệt yêu cầu.",
  framing: "Đặt bìa sách hoặc mặt hộp vào trong khung rồi chụp.",
  searching: "Hướng camera vào bìa sách hoặc mặt hộp đã chọn.",
  tracking: "Đã nhận diện ảnh mốc.",
};

function cameraError(reason: unknown, fallback: string) {
  return reason instanceof Error && /^[A-ZÀ-Ỹ].*[.!]$/u.test(reason.message) ? reason.message : fallback;
}

async function withDeadline<T>(
  signal: AbortSignal,
  timeout: number,
  message: string,
  run: (stepSignal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  const stepSignal = AbortSignal.any([signal, controller.signal]);
  let onAbort: () => void = () => undefined;
  const interrupted = new Promise<never>((_, reject) => {
    onAbort = () => reject(stepSignal.reason);
    stepSignal.addEventListener("abort", onAbort, { once: true });
  });
  const timer = window.setTimeout(() => controller.abort(new Error(message)), timeout);
  try {
    stepSignal.throwIfAborted();
    return await Promise.race([run(stepSignal), interrupted]);
  } finally {
    window.clearTimeout(timer);
    stepSignal.removeEventListener("abort", onAbort);
  }
}

export default function ImageTargetCamera({ src }: { src: string }) {
  const [file, setFile] = useState<File | null>(null);
  const [phase, setPhase] = useState<CameraPhase>("idle");
  const [error, setError] = useState("");
  const [aspect, setAspect] = useState("4 / 3");
  const rotation = useRef(0);
  const tilt = useRef(0);
  const [tool, setTool] = useState<"rotate" | "move">("rotate");
  const zoomValue = useRef(100);
  const controls = useRef<ModelControls | null>(null);
  const gesture = useRef<
    | { kind: "drag"; point: { x: number; y: number } }
    | { kind: "pinch"; distance: number; zoom: number; angle: number }
    | null
  >(null);
  const operation = useRef<AbortController | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const capture = useRef<(() => Promise<void>) | null>(null);
  const target = useRef<{ file: File; data: ArrayBufferLike } | null>(null);
  const cachedModel = useRef<{ src: string; data: ArrayBuffer } | null>(null);

  useEffect(() => {
    const stopOnLeave = () => {
      operation.current?.abort();
      operation.current = null;
      capture.current = null;
      setPhase("idle");
    };
    window.addEventListener("pagehide", stopOnLeave);
    return () => {
      window.removeEventListener("pagehide", stopOnLeave);
      operation.current?.abort();
      operation.current = null;
      capture.current = null;
    };
  }, []);

  const stop = () => {
    operation.current?.abort();
    operation.current = null;
    capture.current = null;
    setPhase("idle");
  };

  const changeZoom = (value: number) => {
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value)));
    zoomValue.current = next;
    controls.current?.zoom(next / 100);
  };

  const changeAngle = (degrees: number, pitchDegrees = tilt.current) => {
    const nextPitch = Math.max(-90, Math.min(90, pitchDegrees));
    rotation.current = degrees;
    tilt.current = nextPitch;
    controls.current?.rotate(degrees * Math.PI / 180, nextPitch * Math.PI / 180);
  };

  const turnBy = (yaw: number, pitchDelta = 0) => {
    changeAngle(((rotation.current + yaw) % 360 + 360) % 360, tilt.current + pitchDelta);
  };

  const handleGesture = (event: TouchEvent<HTMLDivElement>, start: boolean) => {
    const touches = event.touches;
    if (phase !== "tracking" || !touches.length || touches.length > 2) {
      gesture.current = null;
      return;
    }
    const previous = gesture.current;
    const first = touches[0];
    if (touches.length === 1) {
      const rect = event.currentTarget.getBoundingClientRect();
      const point = {
        x: 2 * (first.clientX - rect.left) / rect.width - 1,
        y: 1 - 2 * (first.clientY - rect.top) / rect.height,
      };
      gesture.current = { kind: "drag", point };
      if (!start && previous?.kind === "drag") {
        if (tool === "move") controls.current?.move(previous.point, point);
        else turnBy((point.x - previous.point.x) * 180, (previous.point.y - point.y) * 90);
      }
      return;
    }

    const dx = touches[1].clientX - first.clientX;
    const dy = touches[1].clientY - first.clientY;
    const distance = Math.hypot(dx, dy);
    if (distance === 0) return;
    const angle = Math.atan2(dy, dx);
    if (start || previous?.kind !== "pinch") {
      gesture.current = { kind: "pinch", distance, zoom: zoomValue.current, angle };
      return;
    }
    const delta = angle - previous.angle;
    changeZoom(previous.zoom * distance / previous.distance);
    const incrementalDegrees = Math.atan2(Math.sin(delta), Math.cos(delta)) * 180 / Math.PI;
    turnBy(incrementalDegrees);
    previous.angle = angle;
  };

  const start = async () => {
    if (operation.current) return;
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setError("Camera cần trình duyệt hỗ trợ và địa chỉ HTTPS hoặc localhost.");
      return;
    }
    controls.current = null;
    gesture.current = null;
    changeAngle(0, 0);
    changeZoom(100);
    const controller = new AbortController();
    operation.current = controller;
    const { signal } = controller;
    const feed = video.current!;
    setError("");
    setPhase("loading");
    try {
      const { captureTarget, loadSharedModel, prepareTarget, trackModel } = await withDeadline(
        signal, TARGET_TIMEOUT_MS, "Tải chế độ camera quá lâu. Hãy kiểm tra kết nối và thử lại.",
        () => import("./imageTracking"),
      );
      const cached = cachedModel.current;
      const modelData = cached?.src === src ? cached.data : await withDeadline(
        signal, MODEL_TIMEOUT_MS, "Tải mô hình 3D quá lâu. Hãy kiểm tra kết nối và thử lại.",
        (stepSignal) => loadSharedModel(src, stepSignal),
      );
      signal.throwIfAborted();
      cachedModel.current = { src, data: modelData };
      if (file && target.current?.file !== file) {
        setPhase("preparing");
        const data = await withDeadline(signal, TARGET_TIMEOUT_MS, "Phân tích ảnh mốc quá lâu. Hãy thử ảnh rõ hơn.",
          (stepSignal) => prepareTarget(file, stepSignal));
        signal.throwIfAborted();
        target.current = { file, data };
      }

      setPhase("opening");
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: "environment" }, width: { ideal: 640 }, height: { ideal: 480 } },
      });
      const closeStream = () => {
        stream.getTracks().forEach(track => track.stop());
        if (feed.srcObject === stream) feed.srcObject = null;
      };
      if (signal.aborted) {
        closeStream();
        return;
      }
      const onCameraEnded = () => {
        stop();
        setError("Camera đã ngắt. Bấm bật camera để thử lại.");
      };
      const track = stream.getVideoTracks()[0];
      track?.addEventListener("ended", onCameraEnded, { once: true, signal });
      signal.addEventListener("abort", closeStream, { once: true });
      feed.srcObject = stream;
      await withDeadline(signal, TARGET_TIMEOUT_MS, "Camera đã mở nhưng không gửi hình ảnh. Hãy thử lại.", () => feed.play());
      signal.throwIfAborted();
      setAspect(`${feed.videoWidth} / ${feed.videoHeight}`);
      const beginTracking = async (data: ArrayBufferLike) => {
        const modelControls = await withDeadline(
          signal, TARGET_TIMEOUT_MS, "Khởi động nhận diện ảnh mốc quá lâu. Hãy thử lại.",
          (stepSignal) => trackModel(feed, canvas.current!, modelData, data, stepSignal, (found) => {
            if (!found) gesture.current = null;
            setPhase(found ? "tracking" : "searching");
          }),
        );
        if (signal.aborted) return;
        controls.current = modelControls;
        setPhase("searching");
      };
      if (file && target.current) {
        await beginTracking(target.current.data);
      } else {
        const captureFrame = async () => {
          capture.current = null;
          setPhase("preparing");
          setError("");
          try {
            const data = await withDeadline(signal, TARGET_TIMEOUT_MS, "Phân tích ảnh mốc quá lâu. Hãy thử lại với mặt có hình rõ hơn.",
              (stepSignal) => captureTarget(feed, stepSignal));
            await beginTracking(data);
          } catch (reason) {
            if (signal.aborted) return;
            capture.current = captureFrame;
            setPhase("framing");
            setError(cameraError(reason, "Không dùng được khung hình này. Hãy thử chụp lại."));
          }
        };
        capture.current = captureFrame;
        setPhase("framing");
      }
    } catch (reason) {
      if (signal.aborted) return;
      stop();
      if (reason instanceof DOMException && reason.name === "NotAllowedError") {
        setError("Bạn chưa cấp quyền camera. Hãy bật quyền trong trình duyệt rồi thử lại.");
      } else if (reason instanceof DOMException && ["NotFoundError", "NotReadableError", "OverconstrainedError"].includes(reason.name)) {
        setError("Không mở được camera. Hãy kiểm tra camera và đóng ứng dụng đang sử dụng camera.");
      } else {
        setError(cameraError(reason, "Không khởi động được chế độ camera. Bạn vẫn có thể xem mô hình 3D."));
      }
    }
  };

  const active = phase !== "idle";
  return <section className="ar-camera" aria-labelledby="ar-camera-title">
    <h2 id="ar-camera-title">Xem qua camera bằng ảnh mốc</h2>
    <p id="ar-target-help" className="model-dialog__hint">
      Đặt bìa sách hoặc mặt hộp có hình rõ nằm phẳng. Bạn có thể chụp ngay bằng camera hoặc chọn ảnh có sẵn.
      Ảnh mốc được xử lý trên thiết bị.
    </p>
    <label htmlFor="ar-target-file">Ảnh có sẵn (tùy chọn)</label>
    <input id="ar-target-file" type="file" accept="image/jpeg,image/png,image/webp" disabled={active}
      aria-describedby="ar-target-help" onChange={(event) => {
        target.current = null;
        setFile(event.currentTarget.files?.[0] ?? null);
        setError("");
      }} />
    <div className="model-dialog__actions">
      <button type="button" className="studio-button studio-button--primary" disabled={active} onClick={() => void start()}>Bật camera</button>
      {phase === "framing" && <button type="button" className="studio-button studio-button--primary" onClick={() => void capture.current?.()}>Chụp ảnh mốc</button>}
      {active && <button type="button" className="studio-button studio-button--subtle" onClick={stop}>Tắt camera</button>}
    </div>
    <p role="status" className="ar-camera__status">{messages[phase]}</p>
    {error && <p role="alert" className="model-dialog__error">{error}</p>}
    {phase === "tracking" && <>
      <div className="ar-camera__tools" role="group" aria-label="Thao tác trên khung camera">
        <button type="button" className="studio-button studio-button--subtle" aria-pressed={tool === "rotate"}
          onClick={() => { gesture.current = null; setTool("rotate"); }}>Xoay tự do</button>
        <button type="button" className="studio-button studio-button--subtle" aria-pressed={tool === "move"}
          onClick={() => { gesture.current = null; setTool("move"); }}>Di chuyển</button>
      </div>
      <p className="model-dialog__hint">{tool === "rotate"
        ? "Kéo ngang để xoay, kéo dọc để xem từ trên hoặc dưới. Chụm hai ngón để thu phóng."
        : "Kéo một ngón để di chuyển mô hình trên mặt bìa."}</p>
    </>}
    <div className={phase === "tracking" ? "ar-camera__preview ar-camera__preview--tracking" : "ar-camera__preview"}
      onTouchStart={(event) => handleGesture(event, true)} onTouchMove={(event) => handleGesture(event, false)}
      onTouchEnd={() => { gesture.current = null; }} onTouchCancel={() => { gesture.current = null; }}
      style={{ aspectRatio: aspect }} hidden={phase !== "framing" && phase !== "searching" && phase !== "tracking"}>
      <video ref={video} playsInline muted aria-label="Hình ảnh trực tiếp từ camera" />
      <canvas ref={canvas} aria-hidden="true" />
      {phase === "framing" && <div className="ar-camera__guide" aria-hidden="true" />}
    </div>
  </section>;
}
