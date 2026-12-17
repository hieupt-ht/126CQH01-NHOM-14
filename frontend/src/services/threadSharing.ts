import { api } from "./api";

export type ThreadSnapshot = {
  title: string;
  entries: { prompt: string; imageUrl: string | null }[];
};
export type ShareMode = "invited" | "link";
export type ThreadShare = { token: string; mode: ShareMode; invitedCount: number };
type SharePreview = { preview: ThreadSnapshot; share: ThreadShare | null; revision: string | null };

const settingsPath = (id: string) => "/threads/" + encodeURIComponent(id) + "/share";
export const validShareToken = (token: string) => /^[a-f0-9]{24}\.[a-f0-9]{48}$/.test(token);
export const sharedThreadPath = (token: string) => "/shared#" + token;

export function previewThreadShare(id: string, signal?: AbortSignal) {
  return api<SharePreview>(settingsPath(id), { signal });
}

export function prepareThreadShare(id: string, revision: string, signal?: AbortSignal) {
  return api<ThreadShare>(settingsPath(id), {
    signal, method: "POST", body: JSON.stringify({ mode: "invited", emails: [], revision }),
  });
}

const versionedSettingsPath = (id: string, token: string) =>
  settingsPath(id) + "?version=" + encodeURIComponent(token.split(".")[1]);

export function updateThreadShareAccess(id: string, token: string, mode: ShareMode, emails?: string[], append = false) {
  return api<ThreadShare>(versionedSettingsPath(id, token), {
    method: "PATCH", body: JSON.stringify({ mode, emails, append }),
  });
}

export function revokeThreadShare(id: string, token: string) {
  return api<void>(versionedSettingsPath(id, token), { method: "DELETE" });
}

export function getSharedThread(token: string, signal: AbortSignal) {
  return api<ThreadSnapshot>("/shared-threads/" + encodeURIComponent(token), { signal });
}
