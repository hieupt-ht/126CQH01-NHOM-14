import mongoose, { Types } from "mongoose";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile, unlink, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { DEFAULT_PRESENTATION, applyImageStyle, padImageToRatio, type Presentation } from "./presentation.js";
import {
  DailyUsageModel,
  GenerationModel,
  ImageModel,
  ThreadModel,
} from "../../models/index.js";
import { acquireGenerationLocks, reconcileGenerationLocks, releaseGenerationLocks } from "./locks.js";
import { threadTitleFromPrompt } from "../threads/title.js";
import { continuationUnavailable, findContinuationImage, loadContinuationReference } from "./continuation.js";
import { modelPath, modelPreviewPath } from "../model3d/model3d.js";
import { AppError } from "../../errors/app-error.js";
import type { GenerationDocument } from "../../models/generation.model.js";
import type { ThreadDocument } from "../../models/thread.model.js";
import type { NormalizedReferenceImage } from "./reference-image.js";
import type { ImageProvider } from "../../providers/cloudflare.js";
import {
  containsVietnameseText,
  MAX_TRANSLATED_PROMPT_LENGTH,
  type PromptTranslator,
} from "../../providers/prompt-translation.js";
import {
  digest,
  type ImageStorage,
  type StorageRegistry,
} from "../../storage/storage.js";

export type GenerationOptions = {
  userLimit: number;
  appLimit: number;
  cooldownMs: number;
  checkpointDir: string;
  workerConcurrency?: number;
};
const threadBusy = () => new AppError(409, "THREAD_BUSY", "Lần tạo trước trong cuộc này chưa xong.");
// An accept writes its input files before its transaction commits; cleanup must not treat them
// as orphans while that transaction may still be open.
const INPUT_FILE_GRACE_MS = 10 * 60 * 1000;
const TEXT_MODEL = "@cf/black-forest-labs/flux-1-schnell";
const REFERENCE_MODEL = "@cf/black-forest-labs/flux-2-klein-4b";
export class GenerationService {
  private workerId = randomUUID();
  private locksReconciled = false;
  private timer?: ReturnType<typeof setTimeout>;
  private tickInFlight?: Promise<void>;
  private stopping = false;
  private readonly inFlight = new Set<Promise<void>>();
  constructor(
    private provider: ImageProvider,
    private storage: ImageStorage,
    private options: GenerationOptions,
    private registry?: StorageRegistry,
    private inferenceEnabled = true,
    private promptTranslator?: PromptTranslator,
    private promptTranslationEnabled = false,
  ) {}
  private referencePath(id: Types.ObjectId, index?: number) {
    return join(this.options.checkpointDir, String(id) + (index === undefined ? ".input.png" : `.input.${index}.png`));
  }
  private async removeReferenceImage(id: Types.ObjectId) {
    await Promise.all([
      unlink(this.referencePath(id)).catch(() => undefined),
      unlink(this.referencePath(id) + ".tmp").catch(() => undefined),
      ...Array.from({ length: 4 }, (_, index) => Promise.all([
        unlink(this.referencePath(id, index)).catch(() => undefined),
        unlink(this.referencePath(id, index) + ".tmp").catch(() => undefined),
      ])),
    ]);
  }
  private matchReplay(job: GenerationDocument, fingerprint: string, prompt: string, presentation: Presentation, referenceSha256: string[] | null) {
    const allHashes = job.referenceImages?.length ? job.referenceImages.map(image => image.sha256) : job.referenceImage ? [job.referenceImage.sha256] : [];
    // The continuation image is chosen by the server, not sent by the client: compare only attachments.
    const savedHashes = job.continuedFromImageId ? allHashes.slice(1) : allHashes;
    if (job.requestFingerprint !== fingerprint || job.originalPrompt !== prompt ||
      (job.settings.aspectRatio ?? "auto") !== presentation.aspectRatio ||
      (job.settings.style ?? "none") !== presentation.style ||
      JSON.stringify(savedHashes) !== JSON.stringify(referenceSha256 ?? []))
      throw new AppError(
        409,
        "IDEMPOTENCY_CONFLICT",
        "Mã yêu cầu đã được dùng cho mô tả khác.",
      );
    return job;
  }
  async accept(
    userId: Types.ObjectId,
    requestKey: string,
    prompt: string,
    presentation: Presentation = DEFAULT_PRESENTATION,
    referenceImage?: NormalizedReferenceImage | NormalizedReferenceImage[],
    expectedReferenceSha256?: string | string[],
    threadId?: Types.ObjectId | null,
  ) {
    const attachedImages = referenceImage ? (Array.isArray(referenceImage) ? referenceImage : [referenceImage]) : [];
    const expectedHashes = expectedReferenceSha256 === undefined ? undefined : Array.isArray(expectedReferenceSha256) ? expectedReferenceSha256 : [expectedReferenceSha256];
    const referenceSha256 = attachedImages.length ? attachedImages.map(image => image.sha256) : expectedHashes ?? null;
    if (attachedImages.length > 4 || (expectedHashes && attachedImages.length && JSON.stringify(attachedImages.map(image => image.sha256)) !== JSON.stringify(expectedHashes)))
      throw new AppError(400, "INVALID_REFERENCE_IMAGE", "Ảnh tham chiếu không khớp yêu cầu.");
    if (referenceSha256?.some(hash => !/^[a-f0-9]{64}$/.test(hash)))
      throw new AppError(400, "INVALID_REFERENCE_IMAGE", "Ảnh tham chiếu không hợp lệ.");
    // Preserve fingerprints for legacy/default requests; explicit options are part of intent.
    const intent = presentation.aspectRatio === "auto" && presentation.style === "none"
      ? (referenceSha256 ? JSON.stringify([prompt, presentation.aspectRatio, presentation.style, ...(referenceSha256.length === 1 ? [referenceSha256[0]] : [referenceSha256])]) : prompt)
      : JSON.stringify([prompt, presentation.aspectRatio, presentation.style, ...(referenceSha256 ? (referenceSha256.length === 1 ? [referenceSha256[0]] : [referenceSha256]) : [])]);
    // The thread is part of intent only when the caller names one ("new" for an explicit new
    // thread), so fingerprints of jobs accepted before threads existed stay unchanged.
    const threadIntent = threadId === undefined ? intent : JSON.stringify([intent, threadId ? String(threadId) : "new"]);
    const fingerprint = createHash("sha256").update(threadIntent).digest("hex");
    const replay = await GenerationModel.findOne({ userId, requestKey });
    if (replay) return this.matchReplay(replay, fingerprint, prompt, presentation, referenceSha256);
    if (referenceSha256?.length && !attachedImages.length)
      throw new AppError(400, "REFERENCE_IMAGE_REQUIRED", "Hãy đính kèm lại ảnh để gửi yêu cầu này.");
    // Continuation image is selected and read before the transaction: a read failure must not
    // reserve quota, create a job or take a thread lock. The transaction re-checks the thread.
    let continuedFromImageId: Types.ObjectId | null = null;
    const referenceImages = [...attachedImages];
    if (threadId) {
      const thread = await ThreadModel.findOne({ _id: threadId, userId, hiddenAt: null });
      if (!thread) throw new AppError(404, "NOT_FOUND", "Không tìm thấy cuộc tạo ảnh.");
      // A running job would produce a newer image: fail before any storage read or translation.
      if (thread.activeGenerationId) {
        // The lock may belong to the first copy of this same request, committed after the replay
        // lookup above: answer with that job instead of THREAD_BUSY.
        const committed = await GenerationModel.findOne({ userId, requestKey });
        if (committed) return this.matchReplay(committed, fingerprint, prompt, presentation, referenceSha256);
        throw threadBusy();
      }
      const continuation = await findContinuationImage(userId, thread);
      if (continuation) {
        if (attachedImages.length > 3)
          throw new AppError(400, "INVALID_REFERENCE_IMAGE", "Cuộc này đã dùng ảnh trước làm tham chiếu; chỉ đính kèm thêm tối đa 3 ảnh.");
        let storage: ImageStorage;
        try {
          storage = this.registry?.forObject(continuation.storage) ?? this.storage;
        } catch {
          console.error("Continuation image storage provider is not registered; request rejected before quota reservation.");
          throw continuationUnavailable();
        }
        referenceImages.unshift(await loadContinuationReference(continuation, storage));
        continuedFromImageId = continuation._id;
      }
    }
    let submittedPrompt = prompt;
    if (this.promptTranslationEnabled && containsVietnameseText(prompt)) {
      if (!this.promptTranslator)
        throw new AppError(
          502,
          "GENERATION_FAILED",
          "Không thể dịch mô tả. Yêu cầu chưa được tạo; vui lòng thử lại sau.",
        );
      submittedPrompt = await this.promptTranslator.translateVietnameseToEnglish(prompt);
      if (!submittedPrompt.trim())
        throw new AppError(
          502,
          "GENERATION_FAILED",
          "Không thể dịch mô tả. Yêu cầu chưa được tạo; vui lòng thử lại sau.",
        );
      if (submittedPrompt.length > MAX_TRANSLATED_PROMPT_LENGTH)
        throw new AppError(
          400,
          "INVALID_PROMPT",
          "Bản dịch vượt giới hạn mô tả. Yêu cầu chưa được tạo; vui lòng rút gọn mô tả.",
        );
    }
    const promptEnglish = submittedPrompt !== prompt ? submittedPrompt : undefined;
    submittedPrompt = applyImageStyle(submittedPrompt, presentation.style);
    const id = new Types.ObjectId(),
      now = new Date(),
      dateKey = now.toISOString().slice(0, 10);
    try {
      if (referenceImages.length) {
        await mkdir(this.options.checkpointDir, { recursive: true });
        for (let index = 0; index < referenceImages.length; index++) {
          const path = referenceImages.length === 1 ? this.referencePath(id) : this.referencePath(id, index);
          await writeFile(path + ".tmp", referenceImages[index].bytes, { mode: 0o600 });
          await rename(path + ".tmp", path);
        }
      }
      await mongoose.connection.transaction(async (session) => {
        const existing = await GenerationModel.findOne({
          userId,
          requestKey,
        }).session(session);
        if (existing) {
          this.matchReplay(existing, fingerprint, prompt, presentation, referenceSha256);
          return;
        }
        let jobThreadId: Types.ObjectId;
        let lockedThread: ThreadDocument | null = null;
        if (threadId) {
          const thread = await ThreadModel.findOne({ _id: threadId, userId, hiddenAt: null }).session(session);
          if (!thread) throw new AppError(404, "NOT_FOUND", "Không tìm thấy cuộc tạo ảnh.");
          jobThreadId = thread._id;
          lockedThread = thread;
        } else {
          const [thread] = await ThreadModel.create(
            [{ userId, title: threadTitleFromPrompt(prompt), lastActivityAt: now }],
            { session },
          );
          jobThreadId = thread._id;
        }
        await acquireGenerationLocks(
          { userId, threadId: jobThreadId, generationId: id, now, cooldownMs: this.options.cooldownMs },
          session,
        );
        // Under the thread lock: the image chosen before the transaction must still be the latest,
        // otherwise a job finished in between and this request would edit an outdated image.
        if (lockedThread) {
          const latest = await findContinuationImage(userId, lockedThread, session);
          if (String(latest?._id ?? null) !== String(continuedFromImageId)) throw threadBusy();
        }
        for (const [scopeType, scopeId, limit] of [
          ["user", String(userId), this.options.userLimit],
          ["application", "app", this.options.appLimit],
        ] as const) {
          await DailyUsageModel.updateOne(
            { scopeType, scopeId, dateKey },
            { $setOnInsert: { reservedRequests: 0 } },
            { upsert: true, session },
          );
          const result = await DailyUsageModel.updateOne(
            { scopeType, scopeId, dateKey, reservedRequests: { $lt: limit } },
            { $inc: { reservedRequests: 1 } },
            { session },
          );
          if (!result.modifiedCount)
            throw new AppError(
              429,
              "DAILY_LIMIT_REACHED",
              "Đã hết lượt tạo hôm nay.",
            );
        }
        await GenerationModel.create(
          [
            {
              _id: id,
              userId,
              threadId: jobThreadId,
              continuedFromImageId,
              requestKey,
              requestFingerprint: fingerprint,
              originalPrompt: prompt,
              submittedPrompt,
              referenceImage: referenceImages.length === 1
                ? { sha256: referenceImages[0].sha256, width: referenceImages[0].width, height: referenceImages[0].height, format: referenceImages[0].format }
                : null,
              ...(referenceImages.length > 1 ? { referenceImages: referenceImages.map(image => ({ sha256: image.sha256, width: image.width, height: image.height, format: image.format })) } : {}),
              provider: "cloudflare",
              model: referenceImages.length ? REFERENCE_MODEL : TEXT_MODEL,
              settings: { steps: 4, ...presentation, ...(promptEnglish ? { promptEnglish } : {}),
                ...(this.promptTranslationEnabled && containsVietnameseText(prompt) && this.promptTranslator?.revision
                  ? { promptTranslation: { model: this.promptTranslator.model ?? "unknown", revision: this.promptTranslator.revision } } : {}),
              },
              quotaReservation: {
                dateKey,
                userReserved: true,
                appReserved: true,
                releasedAt: null,
              },
            },
          ],
          { session },
        );
      });
    } catch (error) {
      await this.removeReferenceImage(id);
      await unlink(this.referencePath(id) + ".tmp").catch(() => undefined);
      const existing = await GenerationModel.findOne({ userId, requestKey });
      if (existing) return this.matchReplay(existing, fingerprint, prompt, presentation, referenceSha256);
      throw error;
    }
    const savedJob = await GenerationModel.findOne({ userId, requestKey });
    if (savedJob && String(savedJob._id) !== String(id))
      await this.removeReferenceImage(id);
    return savedJob;
  }
  start() {
    if (this.timer || this.tickInFlight) return;
    this.stopping = false;
    const tick = async () => {
      if (!this.locksReconciled) {
        try {
          await reconcileGenerationLocks();
          this.locksReconciled = true;
        } catch {
          console.error("Generation lock reconciliation failed; claiming waits and retries on the next tick.");
          return;
        }
      }
      try {
        await this.recoverStale();
        // Refill before cleanup so a cleanup failure never stops queued jobs from being claimed.
        this.fillSlots();
        await this.cleanup();
      } catch {
        console.error(
          "Worker operation failed; persisted jobs will be reviewed on the next tick.",
        );
      }
    };
    const schedule = (delayMs: number) => {
      this.timer = setTimeout(() => {
        this.timer = undefined;
        this.tickInFlight = tick().finally(() => {
          this.tickInFlight = undefined;
          if (!this.stopping) schedule(2000);
        });
      }, delayMs);
    };
    schedule(0);
  }
  /** Keep up to workerConcurrency claimAndProcess calls running. Only called after locks are reconciled. */
  private fillSlots() {
    const limit = Math.max(1, this.options.workerConcurrency ?? 1);
    while (!this.stopping && this.inFlight.size < limit) {
      const run: Promise<void> = this.claimAndProcess()
        .then((claimed) => {
          this.inFlight.delete(run);
          // Refill right away only after real work; an empty queue waits for the next tick.
          if (claimed) this.fillSlots();
        })
        .catch(() => {
          this.inFlight.delete(run);
          console.error(
            "Worker operation failed; persisted jobs will be reviewed on the next tick.",
          );
        });
      this.inFlight.add(run);
    }
  }
  async stop() {
    this.stopping = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    await this.tickInFlight;
    while (this.inFlight.size) await Promise.all([...this.inFlight]);
  }
  private async terminal(
    id: Types.ObjectId,
    status: "failed" | "needs_review",
    code: string,
    message: string,
  ) {
    let transitioned = false;
    await mongoose.connection.transaction(async (session) => {
      const job = await GenerationModel.findOneAndUpdate(
        {
          _id: id,
          status: { $in: ["processing", "saving"] },
          "lease.owner": this.workerId,
        },
        {
          $set: {
            status,
            completedAt: new Date(),
            lease: null,
            error: {
              code,
              safeMessage: message,
              stage: status,
              occurredAt: new Date(),
            },
          },
        },
        { session, returnDocument: "after" },
      );
      if (job) {
        transitioned = true;
        await releaseGenerationLocks(job, session);
      }
    });
    if (transitioned) await this.removeReferenceImage(id);
  }
  async runOnce() {
    if (await this.recoverStale()) return;
    await this.claimAndProcess();
  }
  /** Finalize one dispatched job whose lease expired as needs_review. Never resends it. */
  private async recoverStale(): Promise<boolean> {
    const now = new Date();
    // Never resend expired dispatched requests. Claim their lease before finalization.
    const stale = await GenerationModel.findOneAndUpdate(
      { status: "processing", "lease.expiresAt": { $lt: now } },
      {
        $set: {
          "lease.owner": this.workerId,
          "lease.expiresAt": new Date(Date.now() + 300000),
        },
      },
      { returnDocument: "after" },
    );
    if (stale) {
      await this.terminal(
        stale._id,
        "needs_review",
        "RESULT_UNCERTAIN",
        "Server bị gián đoạn khi đang gọi AI; không tự tạo lại.",
      );
      return true;
    }
    return false;
  }
  /** Claim one expired saving job or the oldest queued job and process it. Returns whether a job was claimed. */
  private async claimAndProcess(): Promise<boolean> {
    const now = new Date();
    const lease = {
      owner: this.workerId,
      expiresAt: new Date(Date.now() + 300000),
      heartbeatAt: now,
    };
    let job = await GenerationModel.findOneAndUpdate(
      { status: "saving", "lease.expiresAt": { $lt: now } },
      { $set: { lease } },
      { returnDocument: "after" },
    );
    if (!job && this.inferenceEnabled)
      job = await GenerationModel.findOneAndUpdate(
        { status: "queued" },
        {
          $set: {
            status: "processing",
            startedAt: now,
            lease,
            checkpoint: { stage: "dispatch_intent", storageKey: "" },
          },
        },
        { sort: { createdAt: 1 }, returnDocument: "after" },
      );
    if (!job) return false;
    const path = join(this.options.checkpointDir, String(job._id) + ".bin");
    let dispatchStarted = job.status === "saving";
    const heartbeat = setInterval(() => {
      void GenerationModel.updateOne(
        {
          _id: job._id,
          "lease.owner": this.workerId,
          status: { $in: ["processing", "saving"] },
        },
        {
          $set: {
            "lease.expiresAt": new Date(Date.now() + 300000),
            "lease.heartbeatAt": new Date(),
          },
        },
      ).catch(() => undefined);
    }, 30000);
    try {
      await GenerationModel.updateOne(
        { _id: job._id, "lease.owner": this.workerId },
        { $inc: { savingAttempts: 1 } },
      );
      await mkdir(this.options.checkpointDir, { recursive: true });
      let bytes: Buffer;
      if (job.status === "saving") bytes = await readFile(path);
      else {
        const referenceImages = job.referenceImages?.length
          ? await Promise.all(job.referenceImages.map((_, index) => readFile(this.referencePath(job._id, index))))
          : job.referenceImage ? [await readFile(this.referencePath(job._id))] : [];
        try {
          dispatchStarted = true;
          bytes = await this.provider.generate(job.submittedPrompt, referenceImages);
        } catch (error) {
          const known =
            error instanceof AppError && error.code !== "RESULT_UNCERTAIN";
          await this.terminal(
            job._id,
            known ? "failed" : "needs_review",
            known ? error.code : "RESULT_UNCERTAIN",
            known
              ? error.message
              : "Chưa xác định kết quả AI. Không tự tạo lại.",
          );
          return true;
        }
        await writeFile(path + ".tmp", bytes, { mode: 0o600 });
        await rename(path + ".tmp", path);
        await GenerationModel.updateOne(
          { _id: job._id, "lease.owner": this.workerId },
          {
            $set: {
              status: "saving",
              checkpoint: {
                stage: "bytes_saved",
                storageKey: String(job._id) + ".bin",
              },
            },
          },
        );
        if (job.referenceImage || job.referenceImages?.length) await this.removeReferenceImage(job._id);
      }
      bytes = await padImageToRatio(bytes, (job.settings.aspectRatio ?? "auto") as Presentation["aspectRatio"]);
      if (bytes.length > 10 * 1024 * 1024)
        throw new AppError(
          502,
          "INVALID_IMAGE",
          "Ảnh vượt dung lượng cho phép.",
        );
      const meta = await sharp(bytes, { limitInputPixels: 4096 * 4096 })
        .metadata()
        .catch(() => {
          throw new AppError(
            502,
            "INVALID_IMAGE",
            "Không đọc được định dạng ảnh.",
          );
        });
      if (
        !meta.width ||
        !meta.height ||
        meta.width > 4096 ||
        meta.height > 4096 ||
        !["png", "jpeg", "webp"].includes(meta.format ?? "")
      )
        throw new AppError(
          502,
          "INVALID_IMAGE",
          "Định dạng hoặc kích thước ảnh không hợp lệ.",
        );
      // Force a decode, not just a header read, before committing bytes to cloud.
      await sharp(bytes, { limitInputPixels: 4096 * 4096 })
        .stats()
        .catch(() => {
          throw new AppError(502, "INVALID_IMAGE", "Dữ liệu ảnh không đầy đủ.");
        });
      const storage = await this.storage.put(
        "generations/" + String(job._id) + "/original." + meta.format,
        bytes,
        "image/" + meta.format,
        String(job.userId),
      );
      await mongoose.connection.transaction(async (session) => {
        const owned = await GenerationModel.findOne({
          _id: job._id,
          status: "saving",
          "lease.owner": this.workerId,
        }).session(session);
        if (!owned) throw new Error("Lease lost");
        const image = await ImageModel.findOneAndUpdate(
          { generationId: job._id },
          {
            $setOnInsert: {
              userId: job.userId,
              generationId: job._id,
              title: job.originalPrompt.trim().slice(0, 80),
              storage,
              storageRevision: 1,
              integrity: { sha256: digest(bytes) },
              width: meta.width,
              height: meta.height,
              format: meta.format,
              bytes: bytes.length,
            },
          },
          {
            returnDocument: "after",
            upsert: true,
            session,
            runValidators: true,
          },
        );
        await GenerationModel.updateOne(
          { _id: job._id },
          {
            $set: {
              status: "succeeded",
              imageId: image._id,
              completedAt: new Date(),
              durationMs:
                Date.now() - (job.startedAt ?? job.createdAt).getTime(),
              lease: null,
              error: null,
            },
          },
          { session },
        );
        await releaseGenerationLocks(job, session);
      });
      await unlink(path).catch(() => undefined);
    } catch (error) {
      if (!dispatchStarted) {
        await this.failBeforeDispatch(job._id);
      } else if (error instanceof AppError && error.code === "INVALID_IMAGE")
        await this.terminal(job._id, "failed", error.code, error.message);
      else {
        // Keep durable saving checkpoint for retry; processing without checkpoint is uncertain.
        const saved = await GenerationModel.findById(job._id);
        if (saved?.status === "processing")
          await this.terminal(
            job._id,
            "needs_review",
            "RESULT_UNCERTAIN",
            "Kết quả chưa được lưu đầy đủ; cần kiểm tra.",
          );
        else if ((saved?.savingAttempts ?? 0) >= 3)
          await this.terminal(
            job._id,
            "needs_review",
            "STORAGE_FAILED",
            "Không lưu được ảnh sau ba lần. Checkpoint được giữ để kiểm tra.",
          );
        else
          await GenerationModel.updateOne(
            { _id: job._id, status: "saving", "lease.owner": this.workerId },
            {
              $set: {
                "lease.expiresAt": new Date(Date.now() + 30000),
                error: {
                  code: "STORAGE_FAILED",
                  safeMessage:
                    "Chưa lưu được ảnh; hệ thống giữ checkpoint để phục hồi.",
                  stage: "saving",
                  occurredAt: new Date(),
                },
              },
            },
          );
      }
    } finally {
      clearInterval(heartbeat);
    }
    return true;
  }
  private async failBeforeDispatch(id: Types.ObjectId) {
    let transitioned = false;
    await mongoose.connection.transaction(async (session) => {
      const job = await GenerationModel.findOneAndUpdate(
        {
          _id: id,
          status: "processing",
          "lease.owner": this.workerId,
          "quotaReservation.releasedAt": null,
        },
        {
          $set: {
            status: "failed",
            lease: null,
            completedAt: new Date(),
            "quotaReservation.releasedAt": new Date(),
            error: {
              code: "CHECKPOINT_UNAVAILABLE",
              safeMessage:
                "Chưa gửi được yêu cầu vì không chuẩn bị được nơi lưu tạm. Lượt đã hoàn.",
              stage: "pre_dispatch",
              occurredAt: new Date(),
            },
          },
        },
        { session, returnDocument: "after" },
      );
      if (!job) return;
      transitioned = true;
      for (const [scopeType, scopeId] of [
        ["user", String(job.userId)],
        ["application", "app"],
      ] as const) {
        await DailyUsageModel.updateOne(
          {
            scopeType,
            scopeId,
            dateKey: job.quotaReservation.dateKey,
            reservedRequests: { $gt: 0 },
          },
          { $inc: { reservedRequests: -1 } },
          { session },
        );
      }
      await releaseGenerationLocks(job, session);
    });
    if (transitioned) await this.removeReferenceImage(id);
  }
  async cleanup() {
    const checkpointFiles = await readdir(this.options.checkpointDir).catch(() => [] as string[]);
    const graceStart = Date.now() - INPUT_FILE_GRACE_MS;
    const inputFiles = checkpointFiles
      .filter((name) => /^[a-f0-9]{24}\.input(?:\.\d+)?\.png$/i.test(name))
      // Skip files of ids minted within the grace window: their accept may not have committed yet.
      .filter((name) => Types.ObjectId.isValid(name.slice(0, 24)) && new Types.ObjectId(name.slice(0, 24)).getTimestamp().getTime() < graceStart)
      .slice(0, 100);
    const ids = inputFiles.map((file) => new Types.ObjectId(file.slice(0, 24)));
    const activeIds = new Set((await GenerationModel.find({ _id: { $in: ids }, status: { $in: ["queued", "processing"] } }).select("_id")).map((job) => String(job._id)));
    for (const file of inputFiles) {
      if (!activeIds.has(file.slice(0, 24)))
        await unlink(join(this.options.checkpointDir, file)).catch(() => undefined);
    }
    const images = await ImageModel.find({
      deletedAt: { $ne: null },
      storageDeletionStatus: { $in: ["pending", "failed"] },
      storageCleanupAttempts: { $lt: 5 },
      $or: [{ storageCleanupNextAt: null }, { storageCleanupNextAt: { $lte: new Date() } }],
    }).limit(10);
    for (const image of images) {
      try {
        await rm(modelPath(this.options.checkpointDir, String(image._id)), { force: true });
        await rm(modelPreviewPath(this.options.checkpointDir, String(image._id)), { force: true });
        await (
          this.registry ? this.registry.forObject(image.storage) : this.storage
        ).delete(image.storage);
        await ImageModel.updateOne(
          { _id: image._id },
          { $set: { storageDeletionStatus: "deleted", storageCleanupNextAt: null } },
        );
      } catch {
        await ImageModel.updateOne(
          { _id: image._id },
          { $inc: { storageCleanupAttempts: 1 }, $set: { storageDeletionStatus: "failed", storageCleanupNextAt: new Date(Date.now() + Math.min(3600000, 30000 * 2 ** image.storageCleanupAttempts)) } },
        );
      }
    }
  }
}
