import { useEffect, useRef, useState } from "react";
import { api, ApiError } from "../services/api";
import { startVideo, suggestMotion } from "../services/videos";

export const MAX_MOTION_PROMPT = 1000;
const SUGGEST_TIMEOUT_MS = 50_000;

/**
 * Form state for one motion video: the motion prompt, duration, the Gemini suggestion and the
 * single submit. Polling the created job is left to the caller (dialog or timeline card).
 */
export function useMotionJob(imageId: string | null) {
  const [prompt, updatePrompt] = useState("");
  const [duration, setDuration] = useState(3.5);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [withSound, setWithSound] = useState(false);
  const [soundPrompt, setSoundPrompt] = useState("");
  function setPrompt(value: string) {
    updatePrompt(value);
    setSoundPrompt("");
  }
  const [suggestionKind, setSuggestionKind] = useState<"motion" | "sound" | null>(null);
  const suggesting = suggestionKind !== null;
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  // A new source image starts a fresh form.
  useEffect(() => {
    setPrompt(""); setError(""); setDuration(3.5);
    setSoundEnabled(false); setWithSound(false); setSoundPrompt("");
    if (!imageId) return;
    const controller = new AbortController();
    void api<{ soundEnabled?: boolean }>(`/images/${encodeURIComponent(imageId)}/videos`, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setSoundEnabled(Boolean(result.soundEnabled)); })
      .catch(() => undefined);
    return () => controller.abort();
  }, [imageId]);

  /** Replaces the prompt with Gemini's suggestion; resolves true when one arrived. */
  const suggest = async (sound = false): Promise<boolean> => {
    if (!imageId || suggesting || submitting || (sound && !prompt.trim())) return false;
    setSuggestionKind(sound ? "sound" : "motion"); setError("");
    const timeout = AbortSignal.timeout(SUGGEST_TIMEOUT_MS);
    try {
      const suggestion = await suggestMotion(imageId, timeout, duration, sound ? prompt.trim() : undefined);
      if (alive.current) (sound ? setSoundPrompt : setPrompt)(suggestion);
      return true;
    } catch (reason) {
      if (alive.current) setError(timeout.aborted
        ? "Gợi ý đang mất quá nhiều thời gian. Bạn có thể tự nhập mô tả hoặc thử lại sau."
        : reason instanceof Error ? reason.message : "Không lấy được gợi ý chuyển động.");
      return false;
    } finally { if (alive.current) setSuggestionKind(null); }
  };

  /** Sends the request once and resolves to the job id, or null when it was not accepted. */
  const submit = async (): Promise<string | null> => {
    const text = prompt.trim();
    if (!imageId || !text || submitting || suggesting || (withSound && !soundPrompt.trim())) return null;
    setSubmitting(true); setError("");
    try {
      const job = await startVideo(imageId, text, duration, withSound ? soundPrompt.trim() : undefined);
      return job.id;
    } catch (reason) {
      if (alive.current) setError(reason instanceof ApiError && reason.code === "NETWORK_ERROR"
        ? "Mất kết nối khi gửi yêu cầu. Kiểm tra trạng thái trước khi tạo lại vì yêu cầu có thể đã sử dụng quota."
        : reason instanceof Error ? reason.message : "Không thể tạo video.");
      return null;
    } finally { if (alive.current) setSubmitting(false); }
  };

  return {
    prompt, setPrompt, duration, setDuration, suggest, submit, suggesting, suggestionKind, submitting, error, setError,
    soundEnabled, withSound, setWithSound, soundPrompt, setSoundPrompt,
    canSubmit: Boolean(prompt.trim() && (!withSound || soundPrompt.trim())),
  };
}
