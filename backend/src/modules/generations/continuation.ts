import type { ClientSession, Types } from "mongoose";
import { AppError } from "../../errors/app-error.js";
import { GenerationModel, ImageModel } from "../../models/index.js";
import type { ImageDocument } from "../../models/image.model.js";
import type { ThreadDocument } from "../../models/thread.model.js";
import { digest, type ImageStorage } from "../../storage/storage.js";
import { MAX_REFERENCE_IMAGE_BYTES, normalizeReferenceImage, type NormalizedReferenceImage } from "./reference-image.js";

const SCAN_BATCH = 50;

export const continuationUnavailable = () => new AppError(
  503,
  "CONTINUATION_IMAGE_UNAVAILABLE",
  "Chưa đọc được ảnh trước để sửa tiếp. Yêu cầu chưa được tạo; vui lòng thử lại.",
);

/**
 * Latest image of the thread still owned by the user and not deleted: newest succeeded job
 * first, then the thread's seed image (fork), otherwise null (text-only generation).
 */
export async function findContinuationImage(
  userId: Types.ObjectId,
  thread: ThreadDocument,
  session?: ClientSession,
): Promise<ImageDocument | null> {
  const jobs = GenerationModel.find({ userId, threadId: thread._id, status: "succeeded", imageId: { $ne: null } })
    .sort({ createdAt: -1, _id: -1 })
    .select("imageId")
    .session(session ?? null)
    .cursor({ batchSize: SCAN_BATCH });
  let batch: Types.ObjectId[] = [];
  const pickFrom = async (imageIds: Types.ObjectId[]) => {
    const images = await ImageModel.find({ _id: { $in: imageIds }, userId, deletedAt: null }).session(session ?? null);
    const byId = new Map(images.map((image) => [String(image._id), image]));
    for (const id of imageIds) {
      const image = byId.get(String(id));
      if (image) return image;
    }
    return null;
  };
  try {
    for await (const job of jobs) {
      batch.push(job.imageId!);
      if (batch.length < SCAN_BATCH) continue;
      const image = await pickFrom(batch);
      if (image) return image;
      batch = [];
    }
  } finally {
    await jobs.close();
  }
  if (batch.length) {
    const image = await pickFrom(batch);
    if (image) return image;
  }
  if (!thread.seedImageId) return null;
  return ImageModel.findOne({ _id: thread.seedImageId, userId, deletedAt: null }).session(session ?? null);
}

/** Reads the stored image and prepares it like an uploaded reference; any failure is a safe 503. */
export async function loadContinuationReference(
  image: ImageDocument,
  storage: ImageStorage,
): Promise<NormalizedReferenceImage> {
  let stage = "read";
  try {
    const stream = await storage.openRead(image.storage);
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of stream) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buffer.length;
      if (total > MAX_REFERENCE_IMAGE_BYTES) {
        stream.destroy();
        throw new Error("Continuation image exceeds reference limit");
      }
      chunks.push(buffer);
    }
    const bytes = Buffer.concat(chunks);
    stage = "normalize";
    return await normalizeReferenceImage(bytes, "image/" + image.format, digest(bytes));
  } catch {
    // Safe reason only: no prompt, bytes, storage key or provider message.
    console.error(`Continuation image ${stage} failed for image ${String(image._id)}; request rejected before quota reservation.`);
    throw continuationUnavailable();
  }
}
