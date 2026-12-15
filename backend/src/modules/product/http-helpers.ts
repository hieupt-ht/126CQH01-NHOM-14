import { legacyTranslatedScene } from "../generations/presentation.js";
import { Types } from "mongoose";
import { z } from "zod";
import { AppError } from "../../errors/app-error.js";
import { ThreadModel } from "../../models/index.js";
import type { GenerationDocument } from "../../models/generation.model.js";
import { parseInput } from "../auth/auth.js";

export type CursorField = "createdAt" | "lastActivityAt";

export function objectId(value: unknown): Types.ObjectId {
  if (typeof value !== "string" || !/^[a-f0-9]{24}$/i.test(value))
    throw new AppError(404, "NOT_FOUND", "Không tìm thấy dữ liệu.");
  return new Types.ObjectId(value);
}

export function pageQuery(query: unknown, field: CursorField = "createdAt"): { limit: number; filter: object } {
  const parsed = parseInput(
    z
      .object({
        limit: z.coerce.number().int().min(1).max(50).default(20),
        cursor: z.string().max(300).optional(),
      })
      .strict(),
    query,
  );
  let filter = {};
  if (parsed.cursor !== undefined) {
    try {
      if (!/^[A-Za-z0-9_-]+$/.test(parsed.cursor) ||
          Buffer.from(parsed.cursor, "base64url").toString("base64url") !== parsed.cursor)
        throw new Error("Invalid base64url");
      const cursor = z
        .object({
          id: z.string().regex(/^[a-f0-9]{24}$/),
          date: z.string().datetime(),
        })
        .strict()
        .parse(JSON.parse(Buffer.from(parsed.cursor, "base64url").toString()));
      const date = new Date(cursor.date),
        id = new Types.ObjectId(cursor.id);
      filter = {
        $or: [
          { [field]: { $lt: date } },
          { [field]: date, _id: { $lt: id } },
        ],
      };
    } catch {
      throw new AppError(400, "INVALID_CURSOR", "Mã phân trang không hợp lệ.");
    }
  }
  return { limit: parsed.limit, filter };
}

export function cursorFor(
  records: { _id: Types.ObjectId }[],
  limit: number,
  field: CursorField = "createdAt",
): string | null {
  const last = records[Math.min(limit, records.length) - 1] as { _id: Types.ObjectId } & Partial<Record<CursorField, Date>>;
  return records.length > limit
    ? Buffer.from(
        JSON.stringify({
          id: String(last._id),
          date: last[field]!.toISOString(),
        }),
      ).toString("base64url")
    : null;
}

/** Ids of the owner's threads among these jobs that are still visible (not hidden). */
export async function visibleThreadIdsOf(userId: Types.ObjectId, jobs: GenerationDocument[]): Promise<Set<string>> {
  const threadIds = jobs.map((job) => job.threadId).filter((id): id is Types.ObjectId => Boolean(id));
  if (!threadIds.length) return new Set();
  const threads = await ThreadModel.find({ _id: { $in: threadIds }, userId, hiddenAt: null }).select("_id");
  return new Set(threads.map((thread) => String(thread._id)));
}

export function englishPrompt(job: Pick<GenerationDocument, "settings" | "submittedPrompt">) {
  const text = job.settings.promptEnglish;
  if (typeof text === "string") return text;
  if (job.settings.promptTranslation) return legacyTranslatedScene(job.submittedPrompt, job.settings.style) || undefined;
  return undefined;
}

export function jobDto(job: GenerationDocument, visibleThreadIds: Set<string> = new Set()) {
  return {
    id: String(job._id),
    prompt: job.originalPrompt,
    promptEnglish: englishPrompt(job),
    aspectRatio: job.settings.aspectRatio ?? "auto",
    style: job.settings.style ?? "none",
    usedReferenceImage: Boolean(job.referenceImage || job.referenceImages?.length),
    status: job.status,
    model: job.model,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    completedAt: job.completedAt,
    durationMs: job.durationMs,
    imageId: job.imageId ? String(job.imageId) : null,
    threadId: job.threadId && visibleThreadIds.has(String(job.threadId)) ? String(job.threadId) : null,
    continuedFromImageId: job.continuedFromImageId ? String(job.continuedFromImageId) : null,
    error: job.error
      ? { code: job.error.code, message: job.error.safeMessage }
      : null,
  };
}
