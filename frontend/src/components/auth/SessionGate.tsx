import { useEffect, useState, type ReactNode } from "react";
import { api, ApiError } from "../../services/api";
import { UI_PREVIEW } from "../../services/uiPreview";
import "../../pages/detail/ImageDetailPage.css";
export default function SessionGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (UI_PREVIEW) return;
    const controller = new AbortController();
    setState("loading");
    api("/auth/me", { signal: controller.signal })
      .then(() => {
        if (!controller.signal.aborted) setState("ready");
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) {
          const thread = /^\/app\/create\/([a-f0-9]{24})\/?$/i.exec(window.location.pathname);
          window.location.replace(thread ? "/login#thread=" + thread[1] : "/login");
        }
        else setState("error");
      });
    return () => controller.abort();
  }, [attempt]);
  if (UI_PREVIEW || state === "ready") return children;
  return (
    <main className="detail-state" role="status">
      <h1>
        {state === "loading"
          ? "Đang kiểm tra phiên đăng nhập…"
          : "Không kết nối được dịch vụ tài khoản"}
      </h1>
      {state === "error" && (
        <>
          <p>Hãy khởi động backend và MongoDB rồi thử lại.</p>
          <button
            className="studio-button studio-button--primary"
            onClick={() => setAttempt((value) => value + 1)}
          >
            Thử lại
          </button>
          <a href="/login">Về đăng nhập</a>
        </>
      )}
    </main>
  );
}
