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
  message?: string;
  sourceVideoId?: string;
};

export type VideoState = { status: string; message?: string; contentId?: string; stage?: "sound" };

const POLL_INTERVAL_MS = 2000;
const MAX_POLLS = 180;

export const UNCERTAIN_VIDEO_MESSAGE =
  "Chưa nhận được kết quả từ Hugging Face. Kiểm tra trạng thái trước khi tạo lại vì yêu cầu có thể đã sử dụng quota.";

export function videoContentUrl(id: string) {
  return `/api/v1/video-experiment/${encodeURIComponent(id)}/content`;
}

export async function suggestMotion(imageId: string, signal: AbortSignal, durationSeconds: number, soundPromptSource?: string, musicVariation?: string): Promise<string> {
  const result = await api<{ suggestion: string }>(`/images/${encodeURIComponent(imageId)}/motion-suggestion`, {
    method: "POST", body: JSON.stringify({ durationSeconds, soundPromptSource, musicVariation }), signal,
  });
  return result.suggestion;
}

/** Sends one video request. A fresh Idempotency-Key per call: the caller must never retry blindly. */
export async function startVideo(imageId: string, prompt: string, durationSeconds: number, soundPrompt?: string) {
  return api<{ id: string; status: string }>(`/images/${encodeURIComponent(imageId)}/video-experiment`, {
    method: "POST",
    headers: { "Idempotency-Key": crypto.randomUUID() },
    body: JSON.stringify({ prompt, durationSeconds, soundPrompt }),
  });
}

export function retryVideo(imageId: string, id: string) {
  return api<VideoState>(
    `/images/${encodeURIComponent(imageId)}/video-experiment/${encodeURIComponent(id)}/retry`,
    { method: "POST", body: "{}" },
  );
}

/**
 * Reads the status every 2 seconds until it leaves `processing`, the signal aborts, or the
 * poll budget runs out (then `needs_review`, because the request may already have used quota).
 * A status read error only retries the read; it never re-sends the video request.
 */
export async function pollVideo(id: string, signal: AbortSignal, onProgress?: (state: VideoState) => void): Promise<VideoState> {
  let soundStage = false;
  for (let attempt = 0; attempt < MAX_POLLS; attempt++) {
    await new Promise<void>((resolve) => {
      const cancel = () => { window.clearTimeout(timer); resolve(); };
      const timer = window.setTimeout(() => {
        signal.removeEventListener("abort", cancel);
        resolve();
      }, POLL_INTERVAL_MS);
      signal.addEventListener("abort", cancel, { once: true });
    });
    if (signal.aborted) return { status: "processing" };
    try {
      const state = await api<VideoState>(`/video-experiment/${encodeURIComponent(id)}`, { signal });
      if (state.status !== "processing") return state;
      if (state.stage === "sound" && !soundStage) {
        soundStage = true;
        attempt = 0;
      }
      onProgress?.(state);
    } catch (reason) {
      if (signal.aborted) return { status: "processing" };
      if (reason instanceof ApiError && reason.code !== "NETWORK_ERROR" && reason.status < 500) {
        return { status: "needs_review", message: reason.message };
      }
    }
  }
  return { status: "needs_review", message: soundStage ? "Chưa xác nhận được bản có tiếng. Kiểm tra trong Chi tiết ảnh." : UNCERTAIN_VIDEO_MESSAGE };
}
