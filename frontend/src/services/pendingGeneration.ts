import { aspectOptions, styleOptions, type AspectRatio, type ImageStyle } from "../domain/generationOptions";
export type PendingGeneration = {
  key: string;
  prompt: string;
  threadId: string | null;
  aspectRatio?: AspectRatio;
  style?: ImageStyle;
  referenceImageSha256?: string[];
};
const legacyStorageKey = (userId: string) => "flux.pending-generation." + userId;
const storageKey = (userId: string, threadId: string | null) =>
  legacyStorageKey(userId) + "." + (threadId ?? "new");

function parsePending(raw: string, threadId: string | null): PendingGeneration | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (
      value &&
      typeof value === "object" &&
      "key" in value &&
      "prompt" in value &&
      typeof value.key === "string" &&
      /^[a-zA-Z0-9_-]{16,100}$/.test(value.key) &&
      typeof value.prompt === "string" &&
      value.prompt.trim() &&
      value.prompt.length <= 2048
    ) {
      const options = value as Record<string, unknown>;
      if (options.aspectRatio !== undefined && !aspectOptions.some(item => item.value === options.aspectRatio)) return null;
      if (options.style !== undefined && !styleOptions.some(item => item.value === options.style)) return null;
      // A request stored for another thread must never be replayed into this one.
      if (options.threadId !== undefined && (options.threadId ?? null) !== threadId) return null;
      const hashes = options.referenceImageSha256;
      if (hashes !== undefined && !(typeof hashes === "string" && /^[a-f0-9]{64}$/.test(hashes)) &&
          !(Array.isArray(hashes) && hashes.length > 0 && hashes.length <= 4 && hashes.every(hash => typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash)))) return null;
      return {
        key: value.key,
        prompt: value.prompt,
        threadId,
        aspectRatio: options.aspectRatio as AspectRatio | undefined,
        style: options.style as ImageStyle | undefined,
        referenceImageSha256: typeof hashes === "string" ? [hashes] : hashes as string[] | undefined,
      };
    }
  } catch {
    /* Invalid browser draft is discarded; it cannot initiate a job. */
  }
  return null;
}

export function restorePending(userId: string, threadId: string | null): PendingGeneration | null {
  const key = storageKey(userId, threadId);
  const raw = sessionStorage.getItem(key);
  if (raw) {
    const value = parsePending(raw, threadId);
    if (!value) sessionStorage.removeItem(key);
    if (threadId === null) sessionStorage.removeItem(legacyStorageKey(userId));
    return value;
  }
  if (threadId !== null) return null;
  // Pre-thread key (no suffix): read once as a new-thread request, move it to the new key, then delete it.
  const legacy = sessionStorage.getItem(legacyStorageKey(userId));
  if (!legacy) return null;
  sessionStorage.removeItem(legacyStorageKey(userId));
  const value = parsePending(legacy, null);
  if (value) persistPending(userId, value);
  return value;
}
export function persistPending(userId: string, value: PendingGeneration) {
  sessionStorage.setItem(storageKey(userId, value.threadId), JSON.stringify(value));
}
export function clearPending(userId: string, threadId: string | null) {
  sessionStorage.removeItem(storageKey(userId, threadId));
}
