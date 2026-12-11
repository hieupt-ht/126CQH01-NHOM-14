import { api, ApiError } from "./api";

/** One motion video of a saved image, as the thread timeline returns it. */
export type VideoSummary = {
  id: string;
  imageId: string;
  status: "processing" | "succeeded" | "failed" | "needs_review" | string;
  prompt: string;
  durationSeconds: number;
  createdAt: string;
  contentUrl: string | null;
};

export type VideoState = { status: string; message?: string };

const POLL_INTERVAL_MS = 2000;
const MAX_POLLS = 180;

export const UNCERTAIN_VIDEO_MESSAGE =
  "Chưa nhận được kết quả từ Hugging Face. Kiểm tra trạng thái trước khi tạo lại vì yêu cầu có thể đã sử dụng quota.";

export function videoContentUrl(id: string) {
  return `/api/v1/video-experiment/${encodeURIComponent(id)}/content`;
}

export async function suggestMotion(imageId: string, signal: AbortSignal): Promise<string> {
  const result = await api<{ suggestion: string }>(`/images/${encodeURIComponent(imageId)}/motion-suggestion`, {
    method: "POST", body: "{}", signal,
  });
  return result.suggestion;
}

/** Sends one video request. A fresh Idempotency-Key per call: the caller must never retry blindly. */
export async function startVideo(imageId: string, prompt: string, durationSeconds: number) {
  return api<{ id: string; status: string }>(`/images/${encodeURIComponent(imageId)}/video-experiment`, {
    method: "POST",
    headers: { "Idempotency-Key": crypto.randomUUID() },
    body: JSON.stringify({ prompt, durationSeconds }),
  });
}

/**
 * Reads the status every 2 seconds until it leaves `processing`, the signal aborts, or the
 * poll budget runs out (then `needs_review`, because the request may already have used quota).
 * A status read error only retries the read; it never re-sends the video request.
 */
export async function pollVideo(id: string, signal: AbortSignal): Promise<VideoState> {
  for (let attempt = 0; attempt < MAX_POLLS; attempt++) {
    await new Promise<void>((resolve) => {
      const timer = window.setTimeout(resolve, POLL_INTERVAL_MS);
      signal.addEventListener("abort", () => { window.clearTimeout(timer); resolve(); }, { once: true });
    });
    if (signal.aborted) return { status: "processing" };
    try {
      const state = await api<VideoState>(`/video-experiment/${encodeURIComponent(id)}`, { signal });
      if (state.status !== "processing") return state;
    } catch (reason) {
      if (signal.aborted) return { status: "processing" };
      if (reason instanceof ApiError && reason.code !== "NETWORK_ERROR" && reason.status < 500) {
        return { status: "failed", message: reason.message };
      }
    }
  }
  return { status: "needs_review", message: UNCERTAIN_VIDEO_MESSAGE };
}
