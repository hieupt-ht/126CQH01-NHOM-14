import { Router, raw, type Response } from "express";
import { AvatarService, MAX_AVATAR_BYTES } from "../profile/avatar.js";
import { avatarUrl } from "../profile/dto.js";
import { Types } from "mongoose";
import { z } from "zod";
import { pipeline } from "node:stream/promises";
import { AppError } from "../../errors/app-error.js";
import {
  DailyUsageModel,
  GenerationModel,
  ImageModel,
  UserModel,
} from "../../models/index.js";
import type { ImageDocument } from "../../models/image.model.js";
import {
  principal,
  parseInput,
  requireCsrf,
  requireOrigin,
  requireSession,
  type AuthConfig,
} from "../auth/auth.js";
import type { GenerationService } from "../generations/service.js";
import { ASPECT_RATIOS, IMAGE_STYLES } from "../generations/presentation.js";
import type { StorageRegistry } from "../../storage/storage.js";
import { digest } from "../../storage/storage.js";
import { MAX_REFERENCE_IMAGE_BYTES, normalizeReferenceImage } from "../generations/reference-image.js";
import { createThreadRouter } from "../threads/routes.js";
import { createShareManagementRouter, createShareViewerRouter } from "../threads/sharing.js";
import { cursorFor, jobDto, objectId, pageQuery, visibleThreadIdsOf } from "./http-helpers.js";

import type { VideoExperiment } from "../video/video.js";
import { modelState, type ModelService } from "../model3d/model3d.js";
import { sendModel } from "../model3d/send-model.js";

export type ProductDependencies = {
  video?: VideoExperiment;
  models?: ModelService;
  avatars?: AvatarService;
  generations?: GenerationService;
  registry?: StorageRegistry;
  userLimit?: number;
  appLimit?: number;
};
function normalizeImageSearch(value: string): string {
  return value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").replace(/\s+/g, " ").trim();
}

export function imageDto(image: ImageDocument) {
  return {
    id: String(image._id),
    generationId: String(image.generationId),
    title: image.title,
    createdAt: image.createdAt,
    width: image.width,
    height: image.height,
    format: image.format,
    bytes: image.bytes,
    isFavorite: image.isFavorite === true,
    model3d: modelState(image).status,
    contentUrl: "/api/v1/images/" + image._id + "/content",
    downloadUrl: "/api/v1/images/" + image._id + "/download",
  };
}
export function createProductRouter(
  config: AuthConfig,
  dependencies: ProductDependencies = {},
) {
  const router = Router();
  router.use("/shared-threads", createShareViewerRouter(config, dependencies.registry));
  router.use(requireOrigin(config), requireSession(config));
  router.use((request, response, next) =>
    ["GET", "HEAD", "OPTIONS"].includes(request.method)
      ? next()
      : requireCsrf(request, response, next),
  );
  const owner = (response: Response) => principal(response).user._id;
  router.use("/threads", createShareManagementRouter(owner));
  router.use("/threads", createThreadRouter(owner, dependencies.video));
  const avatarAttempts = new Map<string, { count: number; resetAt: number }>();
  router.put("/users/me/avatar", raw({ type: ["image/png", "image/jpeg", "image/webp"], limit: MAX_AVATAR_BYTES, inflate: false }), async (request, response) => {
    if (!dependencies.avatars) throw new AppError(503, "STORAGE_NOT_CONFIGURED", "Chưa cấu hình kho ảnh đại diện.");
    const mime = request.get("Content-Type")?.split(";")[0].toLowerCase() ?? "";
    if (!["image/png", "image/jpeg", "image/webp"].includes(mime)) throw new AppError(415, "INVALID_AVATAR", "Chọn ảnh PNG, JPEG hoặc WebP.");
    const now = Date.now();
    for (const [key, attempt] of avatarAttempts) if (attempt.resetAt <= now) avatarAttempts.delete(key);
    const key = String(owner(response));
    const attempt = avatarAttempts.get(key) ?? { count: 0, resetAt: now + 15 * 60_000 };
    if (attempt.count >= 10 || (!avatarAttempts.has(key) && avatarAttempts.size >= 10000)) throw new AppError(429, "RATE_LIMITED", "Bạn thay ảnh quá nhanh. Vui lòng thử lại sau.");
    attempt.count++; avatarAttempts.set(key, attempt);
    const user = await dependencies.avatars.replace(owner(response), request.body, mime);
    response.json({ success: true, data: { user: { id: String(user._id), displayName: user.displayName, email: user.email, createdAt: user.createdAt, avatarUrl: avatarUrl(user) } } });
  });
  router.delete("/users/me/avatar", async (_request, response) => {
    if (!dependencies.avatars) throw new AppError(503, "STORAGE_NOT_CONFIGURED", "Chưa cấu hình kho ảnh đại diện.");
    const user = await dependencies.avatars.remove(owner(response));
    response.json({ success: true, data: { user: { id: String(user._id), displayName: user.displayName, email: user.email, createdAt: user.createdAt, avatarUrl: avatarUrl(user) } } });
  });
  router.get("/users/me/avatar", async (_request, response) => {
    if (!dependencies.avatars) throw new AppError(503, "STORAGE_NOT_CONFIGURED", "Chưa cấu hình kho ảnh đại diện.");
    const file = await dependencies.avatars.open(owner(response));
    response.set({ "Content-Type": "image/webp", "Content-Length": String(file.bytes), "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Disposition": 'inline; filename="avatar.webp"' });
    await pipeline(file.stream, response);
  });
  async function ownedImage(id: unknown, response: Response) {
    const image = await ImageModel.findOne({
      _id: objectId(id),
      userId: owner(response),
      deletedAt: null,
    });
    if (!image)
      throw new AppError(404, "NOT_FOUND", "Không tìm thấy hình ảnh.");
    return image;
  }
  function models() {
    if (!dependencies.models) throw new AppError(503, "MODEL_NOT_CONFIGURED", "Chưa cấu hình mô hình 3D trong backend.");
    return dependencies.models;
  }
  router.get("/images/:id/model", async (request, response) => {
    models();
    response.json({ success: true, data: modelState(await ownedImage(request.params.id, response)) });
  });
  router.post("/images/:id/model", async (request, response) => {
    const service = models();
    const input = parseInput(z.object({ regenerate: z.boolean().default(false) }).strict(), request.body);
    const image = await ownedImage(request.params.id, response);
    response.status(202).json({ success: true, data: await service.create(image, input.regenerate) });
  });
  router.get("/images/:id/model/file", async (request, response) => {
    const service = models();
    await sendModel(response, await service.open(await ownedImage(request.params.id, response)));
  });
  router.get("/images/:id/model/input-preview", async (request, response) => {
    const service = models();
    const file = await service.openPreview(await ownedImage(request.params.id, response));
    response.set({
      "Content-Type": "image/webp",
      "Content-Length": String(file.size),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    });
    await pipeline(file.stream, response).catch(() => { if (!response.destroyed) response.destroy(); });
  });
  router.post("/images/:id/model/share", async (request, response) => {
    const service = models();
    parseInput(z.object({}).strict(), request.body);
    response.json({ success: true, data: await service.share(await ownedImage(request.params.id, response)) });
  });
  router.post("/images/:id/motion-suggestion", async (request, response) => {
    if (!dependencies.video) throw new AppError(503, "VIDEO_NOT_CONFIGURED", "Chưa cấu hình Gemini trong backend.");
    const { soundPromptSource, durationSeconds, musicVariation } = parseInput(z.object({
      durationSeconds: z.number().min(0.5).max(5).refine(value => Number.isInteger(value * 2)).default(3.5),
      soundPromptSource: z.string().trim().min(1).max(1000).optional(),
      musicVariation: z.string().trim().max(500).optional(),
    }).strict(), request.body);
    if (soundPromptSource && !dependencies.video.recordedSoundEnabled) throw new AppError(503, "SOUND_UNAVAILABLE", "Tạo âm thanh chưa được cấu hình.");
    const image = await ownedImage(request.params.id, response);
    const job = await GenerationModel.findOne({ _id: image.generationId, userId: owner(response) }).select("originalPrompt settings.style");
    if (!job?.originalPrompt) throw new AppError(404, "PROMPT_NOT_FOUND", "Không tìm thấy mô tả gốc của ảnh.");
    const style = z.enum(IMAGE_STYLES).safeParse(job.settings?.style);
    const suggestion = await dependencies.video.suggest(String(owner(response)), job.originalPrompt,
      { image, durationSeconds, motionPrompt: soundPromptSource, musicVariation, imageStyle: style.data });
    response.json({ success: true, data: { suggestion } });
  });
  router.post("/images/:id/video-experiment", async (request, response) => {
    if (!dependencies.video) throw new AppError(503, "VIDEO_NOT_CONFIGURED", "Chưa cấu hình Gemini video trong backend.");
    const input = parseInput(z.object({ prompt: z.string().trim().min(1).max(1000), durationSeconds: z.number().min(0.5).max(5).refine(value => Number.isInteger(value * 2)).default(3.5), soundPrompt: z.string().trim().min(1).max(500).optional() }).strict(), request.body);
    const key = parseInput(z.string().regex(/^[a-zA-Z0-9_-]{16,100}$/), request.get("Idempotency-Key"));
    const image = await ownedImage(request.params.id, response);
    response.status(202).json({ success: true, data: await dependencies.video.create(String(owner(response)), key, image, input.prompt, input.durationSeconds, input.soundPrompt) });
  });
  router.post("/images/:id/video-experiment/:videoId/retry", async (request, response) => {
    if (!dependencies.video) throw new AppError(503, "VIDEO_NOT_CONFIGURED", "Chưa cấu hình ảnh động.");
    const id = parseInput(z.string().regex(/^[a-f0-9]{64}$/), request.params.videoId);
    parseInput(z.object({}).strict(), request.body);
    const image = await ownedImage(request.params.id, response);
    response.status(202).json({ success: true, data: await dependencies.video.retry(String(owner(response)), id, image) });
  });
  router.get("/images/:id/videos", async (request, response) => {
    if (!dependencies.video) throw new AppError(503, "VIDEO_NOT_CONFIGURED", "Chưa cấu hình ảnh động trong backend.");
    const image = await ownedImage(request.params.id, response);
    response.json({ success: true, data: { soundEnabled: dependencies.video.soundEnabled, recordedSoundEnabled: dependencies.video.recordedSoundEnabled, items: await dependencies.video.list(String(owner(response)), String(image._id)) } });
  });
  router.post("/video-experiment/:id/sound", async (request, response) => {
    if (!dependencies.video) throw new AppError(503, "SOUND_UNAVAILABLE", "Tạo âm thanh chưa được cấu hình.");
    const { prompt, options } = parseInput(z.object({
      prompt: z.string().trim().min(1).max(500),
      options: z.discriminatedUnion("kind", [
        z.object({ kind: z.literal("scene"), startSeconds: z.number().min(0).max(6).optional() }).strict(),
        z.object({ kind: z.literal("music"), volume: z.number().min(0.05).max(0.6).optional() }).strict(),
      ]).optional(),
    }).strict(), request.body);
    const key = parseInput(z.string().regex(/^[a-zA-Z0-9_-]{16,100}$/), request.get("Idempotency-Key"));
    const id = parseInput(z.string().regex(/^[a-f0-9]{64}$/), request.params.id);
    response.status(202).json({ success: true, data: await dependencies.video.addSound(String(owner(response)), id, key, prompt, options) });
  });
  router.get("/video-experiment/:id", async (request, response) => {
    if (!dependencies.video) throw new AppError(503, "VIDEO_NOT_CONFIGURED", "Chưa cấu hình Gemini video.");
    response.json({ success: true, data: await dependencies.video.get(String(owner(response)), String(request.params.id)) });
  });
  router.delete("/video-experiment/:id", async (request, response) => {
    if (!dependencies.video) throw new AppError(503, "VIDEO_NOT_CONFIGURED", "Chưa cấu hình ảnh động.");
    await dependencies.video.remove(String(owner(response)), String(request.params.id));
    response.status(204).end();
  });
  router.get("/video-experiment/:id/content", async (request, response) => {
    if (!dependencies.video) throw new AppError(503, "VIDEO_NOT_CONFIGURED", "Chưa cấu hình Gemini video.");
    const bytes = await dependencies.video.content(String(owner(response)), String(request.params.id));
    response.set({ "Content-Type": "video/mp4", "Content-Length": String(bytes.length), "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
    response.send(bytes);
  });
  router.post(
    "/generations",
    raw({ type: ["multipart/form-data"], limit: MAX_REFERENCE_IMAGE_BYTES * 4 + 64 * 1024, inflate: false }),
    async (request, response) => {
    const promptSchema = z.string().min(1)
      .refine((value) => value.length <= 2048, "Prompt không được vượt quá 2048 UTF-16 code units.")
      .refine((value) => value.trim().length > 0);
    const contentType = request.get("Content-Type") ?? "";
    const mime = contentType.split(";")[0].trim().toLowerCase();
    const jsonInputSchema = z.object({
      aspectRatio: z.enum(ASPECT_RATIOS).default("auto"),
      style: z.enum(IMAGE_STYLES).default("none"),
      prompt: promptSchema,
      referenceImageSha256: z.union([z.string().regex(/^[a-f0-9]{64}$/i), z.array(z.string().regex(/^[a-f0-9]{64}$/i)).min(1).max(4)]).optional(),
      threadId: z.string().max(100).optional(),
    }).strict();
    let prompt: string;
    let aspectRatio: (typeof ASPECT_RATIOS)[number];
    let style: (typeof IMAGE_STYLES)[number];
    let referenceImage: Awaited<ReturnType<typeof normalizeReferenceImage>>[] = [];
    let expectedHash: string[] | undefined;
    let threadId: Types.ObjectId | undefined;
    if (mime === "multipart/form-data") {
      if (!Buffer.isBuffer(request.body))
        throw new AppError(400, "INVALID_REFERENCE_IMAGE", "Ảnh tham chiếu bị thiếu.");
      let form: FormData;
      try {
        form = await new Request("http://flux.local", {
          method: "POST",
          headers: { "Content-Type": contentType },
          body: new Uint8Array(request.body as Buffer),
        }).formData();
      } catch {
        throw new AppError(400, "INVALID_REFERENCE_IMAGE", "Dữ liệu ảnh đính kèm không hợp lệ.");
      }
      const allowedFields = new Set(["prompt", "aspectRatio", "style", "referenceImage", "referenceImageSha256", "threadId"]);
      if ([...form.keys()].some((field) => !allowedFields.has(field)) ||
          ["prompt", "aspectRatio", "style", "threadId"].some((field) => form.getAll(field).length > 1))
        throw new AppError(400, "INVALID_REFERENCE_IMAGE", "Thông tin ảnh đính kèm không hợp lệ.");
      const uploadedFiles = form.getAll("referenceImage");
      const hashes = form.getAll("referenceImageSha256");
      if (!uploadedFiles.length || uploadedFiles.length > 4 || hashes.length !== uploadedFiles.length ||
          uploadedFiles.some(file => typeof file === "string" || typeof file.arrayBuffer !== "function"))
        throw new AppError(400, "INVALID_REFERENCE_IMAGE", "Ảnh tham chiếu bị thiếu.");
      expectedHash = hashes.map(hash => parseInput(z.string().regex(/^[a-f0-9]{64}$/i), hash).toLowerCase());
      const files = uploadedFiles as File[];
      for (let index = 0; index < files.length; index++) {
        const uploadedFile = files[index];
        const rawImage = Buffer.from(await uploadedFile.arrayBuffer());
        const rawHash = digest(rawImage);
        if (rawHash !== expectedHash[index]) throw new AppError(400, "INVALID_REFERENCE_IMAGE", "Không xác minh được ảnh tham chiếu.");
        referenceImage.push(await normalizeReferenceImage(rawImage, uploadedFile.type.toLowerCase(), rawHash));
      }
      prompt = parseInput(promptSchema, form.get("prompt"));
      aspectRatio = parseInput(z.enum(ASPECT_RATIOS).default("auto"), form.get("aspectRatio") ?? undefined);
      style = parseInput(z.enum(IMAGE_STYLES).default("none"), form.get("style") ?? undefined);
      const formThreadId = form.get("threadId");
      if (formThreadId !== null) threadId = objectId(formThreadId);
    } else if (mime === "application/json") {
      const input = parseInput(jsonInputSchema, request.body);
      prompt = input.prompt;
      aspectRatio = input.aspectRatio;
      style = input.style;
      if (input.threadId !== undefined) threadId = objectId(input.threadId);
      const hashes = input.referenceImageSha256;
      expectedHash = hashes === undefined ? undefined : (Array.isArray(hashes) ? hashes : [hashes]).map(hash => hash.toLowerCase());
    } else {
      throw new AppError(415, "INVALID_REQUEST_CONTENT_TYPE", "Yêu cầu phải là JSON hoặc ảnh đính kèm dạng multipart.");
    }
    const key = parseInput(
      z.string().regex(/^[a-zA-Z0-9_-]{16,100}$/),
      request.get("Idempotency-Key"),
    );
    if (!dependencies.generations)
      throw new AppError(
        503,
        "GENERATION_NOT_CONFIGURED",
        "Chưa cấu hình Cloudflare và Cloudinary. Chưa nhận job hoặc trừ lượt.",
      );
    const job = await dependencies.generations.accept(
      owner(response),
      key,
      prompt,
      { aspectRatio, style },
      referenceImage,
      expectedHash,
      threadId,
    );
    response.status(202).json({ success: true, data: jobDto(job!, await visibleThreadIdsOf(owner(response), [job!])) });
  });
  router.get("/generations", async (request, response) => {
    const { limit, filter } = pageQuery(request.query);
    const jobs = await GenerationModel.find({
      userId: owner(response),
      ...filter,
    })
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1);
    const imageIds = jobs.map((job) => job.imageId).filter(Boolean);
    const available = new Set(
      (
        await ImageModel.find({
          _id: { $in: imageIds },
          userId: owner(response),
          deletedAt: null,
        }).select("_id")
      ).map((image) => String(image._id)),
    );
    const visibleThreads = await visibleThreadIdsOf(owner(response), jobs);
    response.json({
      success: true,
      data: {
        items: jobs
          .slice(0, limit)
          .map((job) => ({
            ...jobDto(job, visibleThreads),
            imageDeleted: Boolean(
              job.imageId && !available.has(String(job.imageId)),
            ),
          })),
        nextCursor: cursorFor(jobs, limit),
      },
    });
  });
  router.get("/generations/:id", async (request, response) => {
    const job = await GenerationModel.findOne({
      _id: objectId(request.params.id),
      userId: owner(response),
    });
    if (!job) throw new AppError(404, "NOT_FOUND", "Không tìm thấy yêu cầu.");
    const exists = job.imageId
      ? await ImageModel.exists({
          _id: job.imageId,
          userId: owner(response),
          deletedAt: null,
        })
      : false;
    response.json({
      success: true,
      data: { ...jobDto(job, await visibleThreadIdsOf(owner(response), [job])), imageDeleted: Boolean(job.imageId && !exists) },
    });
  });
  router.get("/images", async (request, response) => {
    const { search, favorite, ...paging } = parseInput(z.object({
      search: z.string().trim().max(120).optional(),
      favorite: z.literal("true").optional(),
      cursor: z.string().optional(),
      limit: z.string().optional(),
    }).strict(), request.query);
    const { limit, filter } = pageQuery(paging);
    const userId = owner(response);
    const scope = { userId, deletedAt: null, ...(favorite ? { isFavorite: true } : {}) };
    const sort = { createdAt: -1, _id: -1 } as const;
    const searchText = normalizeImageSearch(search ?? "");
    const images: ImageDocument[] = [];
    if (!searchText) {
      images.push(...await ImageModel.find({ ...scope, ...filter }).sort(sort).limit(limit + 1));
    } else {
      // Match existing images without backfilling records or interpreting input as a regex.
      const batchSize = 100;
      let after = filter;
      while (images.length <= limit) {
        const batch = await ImageModel.find({ ...scope, ...after }).sort(sort).limit(batchSize);
        const jobs = await GenerationModel.find({ userId, _id: { $in: batch.map(image => image.generationId) } })
          .select("_id originalPrompt").lean();
        const prompts = new Map(jobs.map(job => [String(job._id), normalizeImageSearch(job.originalPrompt)]));
        for (const image of batch) {
          const prompt = prompts.get(String(image.generationId)) ?? "";
          if (normalizeImageSearch(image.title).includes(searchText) || prompt.includes(searchText)) images.push(image);
          if (images.length > limit) break;
        }
        if (batch.length < batchSize) break;
        const last = batch[batch.length - 1];
        after = { $or: [
          { createdAt: { $lt: last.createdAt } },
          { createdAt: last.createdAt, _id: { $lt: last._id } },
        ] };
      }
    }
    const page = images.slice(0, limit);
    const jobs = await GenerationModel.find({
      _id: { $in: page.map((image) => image.generationId) },
      userId: owner(response),
    }).select("_id model");
    const models = new Map(jobs.map((job) => [String(job._id), job.model]));
    response.json({
      success: true,
      data: {
        items: page.map((image) => ({
          ...imageDto(image),
          model: models.get(String(image.generationId)) ?? "",
        })),
        nextCursor: cursorFor(images, limit),
      },
    });
  });
  router.get("/images/:id", async (request, response) => {
    const image = await ownedImage(request.params.id, response);
    const job = await GenerationModel.findOne({
      _id: image.generationId,
      userId: owner(response),
    });
    response.json({
      success: true,
      data: {
        ...imageDto(image),
        prompt: job?.originalPrompt ?? "",
        model: job?.model ?? "",
      },
    });
  });
  router.patch("/images/:id", async (request, response) => {
    const input = parseInput(
      z.object({
        title: z.string().trim().min(1).max(120).optional(),
        isFavorite: z.boolean().optional(),
      }).strict().refine(value => value.title !== undefined || value.isFavorite !== undefined),
      request.body,
    );
    const image = await ImageModel.findOneAndUpdate(
      {
        _id: objectId(request.params.id),
        userId: owner(response),
        deletedAt: null,
      },
      { $set: input },
      { returnDocument: "after", runValidators: true },
    );
    if (!image)
      throw new AppError(404, "NOT_FOUND", "Không tìm thấy hình ảnh.");
    response.json({ success: true, data: imageDto(image) });
  });
  router.delete("/images/:id", async (request, response) => {
    const image = await ImageModel.findOneAndUpdate(
      {
        _id: objectId(request.params.id),
        userId: owner(response),
        deletedAt: null,
      },
      { $set: { deletedAt: new Date(), storageDeletionStatus: "pending" } },
      { returnDocument: "after" },
    );
    if (!image)
      throw new AppError(404, "NOT_FOUND", "Không tìm thấy hình ảnh.");
    response.status(204).end();
  });
  router.delete("/images", async (request, response) => {
    const input = parseInput(
      z.union([
        z.object({ ids: z.array(z.string().regex(/^[a-f0-9]{24}$/i)).min(2) }).strict(),
        z.object({ all: z.literal(true) }).strict(),
      ]),
      request.body,
    );
    const filter = "all" in input ? {} : { _id: { $in: input.ids.map((id) => new Types.ObjectId(id)) } };
    const result = await ImageModel.updateMany(
      { userId: owner(response), deletedAt: null, ...filter },
      { $set: { deletedAt: new Date(), storageDeletionStatus: "pending" } },
    );
    response.json({ success: true, data: { deletedCount: result.modifiedCount } });
  });
  for (const mode of ["content", "download"])
    router.get("/images/:id/" + mode, async (request, response) => {
      const image = await ownedImage(request.params.id, response);
      if (!dependencies.registry)
        throw new AppError(
          503,
          "STORAGE_NOT_CONFIGURED",
          "Chưa cấu hình kho ảnh.",
        );
      let stream;
      try {
        stream = await dependencies.registry
          .forObject(image.storage)
          .openRead(image.storage);
      } catch {
        throw new AppError(
          503,
          "STORAGE_UNAVAILABLE",
          "Không đọc được file ảnh. Vui lòng thử lại sau.",
        );
      }
      response.setHeader("Content-Type", "image/" + image.format);
      response.setHeader("Content-Length", String(image.bytes));
      response.setHeader(
        "Content-Disposition",
        (mode === "download" ? "attachment" : "inline") +
          '; filename="image-' +
          image._id +
          "." +
          image.format +
          '"',
      );
      response.setHeader("Cache-Control", "private, no-store");
      response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
      try {
        await pipeline(stream, response);
      } catch {
        // pipeline terminates partial transfers; never log SDK errors or turn
        // truncated bytes into a successful JSON response.
        if (!response.destroyed) response.destroy();
      }
    });
  router.get("/usage/me", async (_request, response) => {
    const dateKey = new Date().toISOString().slice(0, 10);
    const usage = await DailyUsageModel.findOne({
      scopeType: "user",
      scopeId: String(owner(response)),
      dateKey,
    });
    const appUsage = await DailyUsageModel.findOne({
      scopeType: "application",
      scopeId: "app",
      dateKey,
    });
    const limit = dependencies.userLimit ?? 5,
      appLimit = dependencies.appLimit ?? 20;
    response.json({
      success: true,
      data: {
        grantedToday: limit,
        acceptedToday: usage?.reservedRequests ?? 0,
        remainingToday: Math.max(
          0,
          Math.min(
            limit - (usage?.reservedRequests ?? 0),
            appLimit - (appUsage?.reservedRequests ?? 0),
          ),
        ),
        resetAt: new Date(Date.parse(dateKey) + 86400000),
        configured: Boolean(dependencies.generations),
      },
    });
  });
  router.patch("/users/me", async (request, response) => {
    const input = parseInput(
      z.object({ displayName: z.string().trim().min(1).max(80) }).strict(),
      request.body,
    );
    const user = await UserModel.findByIdAndUpdate(
      owner(response),
      { $set: input },
      { returnDocument: "after", runValidators: true },
    );
    if (!user)
      throw new AppError(401, "UNAUTHENTICATED", "Vui lòng đăng nhập lại.");
    response.json({
      success: true,
      data: {
        user: {
          id: String(user._id),
          displayName: user.displayName,
          email: user.email,
          createdAt: user.createdAt,
          avatarUrl: avatarUrl(user),
        },
      },
    });
  });
  router.get("/stats/me", async (_request, response) => {
    const userId = owner(response);
    const [jobsByDay, jobsByStatus, duration, totals] = await Promise.all([
      GenerationModel.aggregate([
        { $match: { userId } },
        {
          $group: {
            _id: {
              $dateToString: {
                format: "%Y-%m-%d",
                date: "$createdAt",
                timezone: "Asia/Ho_Chi_Minh",
              },
            },
            count: { $sum: 1 },
          },
        },
        { $sort: { _id: -1 } },
        { $limit: 30 },
      ]),
      GenerationModel.aggregate([
        { $match: { userId } },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]),
      GenerationModel.aggregate([
        { $match: { userId, status: "succeeded" } },
        { $group: { _id: null, average: { $avg: "$durationMs" } } },
      ]),
      ImageModel.aggregate([
        { $match: { userId, deletedAt: null } },
        {
          $group: {
            _id: null,
            savedImages: { $sum: 1 },
            bytes: { $sum: "$bytes" },
          },
        },
      ]),
    ]);
    response.json({
      success: true,
      data: {
        jobsByDay,
        jobsByStatus,
        averageDurationMs: duration[0]?.average ?? null,
        totals: totals[0] ?? { savedImages: 0, bytes: 0 },
      },
    });
  });
  return router;
}
