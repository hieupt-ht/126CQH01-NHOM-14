import { api } from "./api";

export type ModelState = { status: "none" | "processing" | "succeeded" | "failed"; bytes: number; message: string | null };

const path = (imageId: string) => `/images/${encodeURIComponent(imageId)}/model`;

export const getModel = (imageId: string, signal?: AbortSignal) => api<ModelState>(path(imageId), { signal });

export const createModel = (imageId: string, regenerate: boolean) =>
  api<ModelState>(path(imageId), { method: "POST", body: JSON.stringify({ regenerate }) });

export const modelFileUrl = (imageId: string, bytes: number) => `/api/v1${path(imageId)}/file?v=${bytes}`;

export const shareModel = (imageId: string) =>
  api<{ token: string; expiresAt: string }>(path(imageId) + "/share", { method: "POST", body: "{}" });
