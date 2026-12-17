import { createElement, useEffect, useRef, useState } from "react";

/** Wraps <model-viewer>; the library (and three.js) is downloaded only when a model is shown. */
export default function ModelViewer({ src, alt, ar = false, onError }: {
  src: string;
  alt: string;
  ar?: boolean;
  onError(): void;
}) {
  const [ready, setReady] = useState(false);
  const element = useRef<HTMLElement>(null);
  const report = useRef(onError);
  report.current = onError;
  useEffect(() => {
    let active = true;
    import("@google/model-viewer").then(() => { if (active) setReady(true); }, () => { if (active) report.current(); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    const node = element.current;
    if (!node) return;
    const handle = () => report.current();
    node.addEventListener("error", handle);
    return () => node.removeEventListener("error", handle);
  }, [ready, src]);
  if (!ready) return <p role="status">Đang tải khung xem 3D…</p>;
  return createElement("model-viewer", {
    ref: element,
    class: "model-viewer",
    src,
    alt,
    "camera-controls": true,
    "touch-action": "pan-y",
    ...(ar ? { "shadow-intensity": "1" } : {
      "environment-image": "neutral",
      "tone-mapping": "neutral",
      "shadow-intensity": "0.45",
      "shadow-softness": "0.8",
    }),
    ...(ar ? { ar: true, "ar-modes": "webxr scene-viewer" } : {}),
  }, ar ? createElement("button", { slot: "ar-button", className: "studio-button studio-button--primary model-viewer__ar" }, "Đặt vào phòng của bạn") : null);
}
