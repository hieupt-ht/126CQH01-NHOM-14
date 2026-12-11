import { useEffect, useRef, useState } from "react";
import { ApiError } from "../services/api";
import { startVideo, suggestMotion } from "../services/videos";

export const MAX_MOTION_PROMPT = 1000;
const SUGGEST_TIMEOUT_MS = 50_000;

/**
 * Form state for one motion video: the motion prompt, duration, the Gemini suggestion and the
 * single submit. Polling the created job is left to the caller (dialog or timeline card).
 */
export function useMotionJob(imageId: string | null) {
  const [prompt, setPrompt] = useState("");
  const [duration, setDuration] = useState(3.5);
  const [suggesting, setSuggesting] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  // A new source image starts a fresh form.
  useEffect(() => { setPrompt(""); setError(""); setDuration(3.5); }, [imageId]);

  /** Replaces the prompt with Gemini's suggestion; resolves true when one arrived. */
  const suggest = async (): Promise<boolean> => {
    if (!imageId || suggesting || submitting) return false;
    setSuggesting(true); setError("");
    const timeout = AbortSignal.timeout(SUGGEST_TIMEOUT_MS);
    try {
      const suggestion = await suggestMotion(imageId, timeout);
      if (alive.current) setPrompt(suggestion);
      return true;
    } catch (reason) {
      if (alive.current) setError(timeout.aborted
        ? "Gợi ý đang mất quá nhiều thời gian. Bạn có thể tự nhập mô tả chuyển động hoặc thử lại sau."
        : reason instanceof Error ? reason.message : "Không lấy được gợi ý chuyển động.");
      return false;
    } finally { if (alive.current) setSuggesting(false); }
  };

  /** Sends the request once and resolves to the job id, or null when it was not accepted. */
  const submit = async (): Promise<string | null> => {
    const text = prompt.trim();
    if (!imageId || !text || submitting || suggesting) return null;
    setSubmitting(true); setError("");
    try {
      const job = await startVideo(imageId, text, duration);
      return job.id;
    } catch (reason) {
      if (alive.current) setError(reason instanceof ApiError && reason.code === "NETWORK_ERROR"
        ? "Mất kết nối khi gửi yêu cầu. Kiểm tra trạng thái trước khi tạo lại vì yêu cầu có thể đã sử dụng quota."
        : reason instanceof Error ? reason.message : "Không thể tạo video.");
      return null;
    } finally { if (alive.current) setSubmitting(false); }
  };

  return { prompt, setPrompt, duration, setDuration, suggest, submit, suggesting, submitting, error, setError };
}
