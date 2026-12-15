import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
export type ImageRecord = {
  id: string;
  generationId: string;
  title: string;
  titleEnglish?: string;
  createdAt: string;
  width: number;
  height: number;
  format: string;
  bytes: number;
  contentUrl: string;
  downloadUrl: string;
  isFavorite: boolean;
  prompt?: string;
  promptEnglish?: string;
  model?: string;
  model3d?: import("./models3d").ModelState["status"];
};
export type GenerationRecord = {
  usedReferenceImage?: boolean;
  aspectRatio?: import("../domain/generationOptions").AspectRatio;
  style?: import("../domain/generationOptions").ImageStyle;
  id: string;
  prompt: string;
  promptEnglish?: string;
  status:
    | "queued"
    | "processing"
    | "saving"
    | "succeeded"
    | "failed"
    | "needs_review";
  imageId: string | null;
  /** Null for legacy jobs or jobs whose thread is hidden. */
  threadId: string | null;
  /** Set when the server continued from the thread's latest image (not a user attachment). */
  continuedFromImageId: string | null;
  imageDeleted?: boolean;
  /** Motion videos of this image (thread timeline only). */
  videos?: import("./videos").VideoSummary[];
  /** 3D model status of this image (thread timeline only). */
  model3d?: import("./models3d").ModelState["status"];
  startedAt: string | null;
  completedAt: string | null;
  model: string;
  createdAt: string;
  durationMs: number | null;
  error: { code: string; message: string } | null;
};
export type UsageRecord = {
  grantedToday: number;
  remainingToday: number;
  acceptedToday: number;
  resetAt: string;
  configured: boolean;
};
export type StatsRecord = {
  totals: { savedImages: number; bytes: number };
  averageDurationMs: number | null;
  jobsByDay: { _id: string; count: number }[];
  jobsByStatus: { _id: string; count: number }[];
};
export type Page<T> = { items: T[]; nextCursor: string | null };
export function useResource<T>(path: string | null, refreshKey = 0) {
  const [result, setResult] = useState<{ path: string | null; data: T | null; error: string; loading: boolean }>({
    path, data: null, error: "", loading: true,
  });
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision((value) => value + 1), []);
  useEffect(() => {
    if (path === null) return;
    const controller = new AbortController();
    setResult((current) => ({ path, data: current.path === path ? current.data : null, error: "", loading: true }));
    api<T>(path, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setResult({ path, data, error: "", loading: false });
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setResult((current) => ({
          path, data: current.path === path ? current.data : null, loading: false,
          error: reason instanceof Error ? reason.message : "Không tải được dữ liệu.",
        }));
      });
    return () => controller.abort();
  }, [path, revision, refreshKey]);
  return path === null ? { data: null, error: "", loading: false, reload } : result.path === path ? { ...result, reload } : { data: null, error: "", loading: true, reload };
}
