import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import sharp from "sharp";
import { Client } from "@gradio/client";
import { jwtVerify, SignJWT } from "jose";
import { AppError } from "../../errors/app-error.js";
import { ImageModel } from "../../models/index.js";
import type { ImageDocument } from "../../models/image.model.js";
import type { StorageRegistry } from "../../storage/storage.js";

export const MAX_MODEL_BYTES = 40 * 1024 * 1024;
const MAX_PREVIEW_BYTES = 4 * 1024 * 1024;
const MAX_MODELS_PER_USER = 20;
const STALE_AFTER_MS = 10 * 60_000;
const SHARE_SECONDS = 10 * 60;
const SHARE_AUDIENCE = "flux-studio-ar";
const SPACE = "trellis-community/TRELLIS";
const SPACE_HOST = "trellis-community-trellis.hf.space";

/** Models live beside the image checkpoints so production keeps them in the same named volume. */
export function modelPath(imageStorageDir: string, imageId: string): string {
  return join(dirname(imageStorageDir), "models", imageId + ".glb");
}

export function modelPreviewPath(imageStorageDir: string, imageId: string): string {
  return join(dirname(imageStorageDir), "models", imageId + ".source.webp");
}

async function downloadSpaceFile(file: unknown, token: string, limit: number): Promise<Buffer> {
  const fileUrl = (file as { url?: unknown } | null)?.url;
  if (typeof fileUrl !== "string" || !URL.canParse(fileUrl)) throw new Error("missing model URL");
  const url = new URL(fileUrl);
  if (url.protocol !== "https:" || url.hostname !== SPACE_HOST) throw new Error("unexpected model URL");
  const response = await fetch(url, {
    signal: AbortSignal.timeout(60_000), redirect: "error", headers: { Authorization: "Bearer " + token },
  });
  if (!response.ok || !response.body) throw new Error("model download HTTP " + response.status);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > limit) throw new Error("model too large");
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

async function previewFromPreparedImage(file: unknown, token: string): Promise<Buffer> {
  const bytes = await downloadSpaceFile(file, token, MAX_PREVIEW_BYTES);
  return sharp(bytes, { limitInputPixels: 4096 ** 2 })
    .resize({ width: 600, height: 600, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 85 })
    .toBuffer();
}

/** Binary glTF 2.0 header: magic, version, declared total length. */
export function isGlb(bytes: Buffer): boolean {
  return bytes.length >= 20 && bytes.toString("ascii", 0, 4) === "glTF" &&
    bytes.readUInt32LE(4) === 2 && bytes.readUInt32LE(8) === bytes.length;
}

type GeneratedModel = { glb: Buffer; preview: Buffer | null };
export type ModelGenerator = (image: Buffer, mime: string) => Promise<Buffer | GeneratedModel>;

const providerStages = {
  connect: "Kết nối Space",
  session: "Mở phiên TRELLIS",
  preprocess: "Tiền xử lý ảnh",
  generate: "Dựng và xuất mô hình",
  download: "Tải file GLB",
} as const;
type ProviderStage = keyof typeof providerStages;

class ModelProviderError extends Error {
  constructor(readonly stage: ProviderStage, cause: unknown) {
    super("TRELLIS failed", { cause });
  }
}

export function trellisGenerator(token: string): ModelGenerator {
  return async (bytes, mime) => {
    let stage: ProviderStage = "connect";
    let client: Client | undefined;
    try {
      client = await Client.connect(SPACE, { token: token as `hf_${string}` });
      stage = "session";
      await client.predict("/start_session", {});
      stage = "preprocess";
      const prepared = await client.predict("/preprocess_image", { image: new Blob([new Uint8Array(bytes)], { type: mime }) });
      const preparedImage = (prepared.data as unknown[])[0];
      if (!preparedImage) throw new Error("missing prepared image");
      stage = "generate";
      const result = await client.predict("/generate_and_extract_glb", {
        image: preparedImage, multiimages: [], seed: Math.floor(Math.random() * 2 ** 31),
        // Space defaults. 0.90 / 1536 were tried but heavier extraction can exceed the Space's 120 s GPU limit.
        mesh_simplify: 0.95, texture_size: 1024,
      });
      stage = "download";
      const glb = await downloadSpaceFile((result.data as unknown[])[2], token, MAX_MODEL_BYTES);
      const preview = await previewFromPreparedImage(preparedImage, token).catch(() => null);
      return { glb, preview };
    } catch (error) {
      throw new ModelProviderError(stage, error);
    } finally { client?.close(); }
  };
}

/** Copy only numeric quota details from the provider response. */
function quotaDetail(message: string): string {
  const seconds = /\((\d+)s requested vs\. (\d+)s left\)/i.exec(message);
  const wait = /try again in (\d+):(\d{2}):(\d{2})/i.exec(message);
  const duration = seconds ? ` Cần ${seconds[1]} giây GPU, còn ${seconds[2]} giây.` : "";
  if (!wait) return duration + " Vui lòng thử lại sau.";
  const [hours, minutes, remainingSeconds] = wait.slice(1).map(Number);
  const time = hours || minutes ? `${hours} giờ ${minutes} phút` : `${remainingSeconds} giây`;
  return duration + ` Thử lại sau ${time}.`;
}

/** Server log only: one short line with anything token-shaped removed. */
function logSafe(message: string): string {
  return message.replace(/hf_[A-Za-z0-9]+/g, "hf_***").replace(/\s+/g, " ").trim().slice(0, 240);
}

export function safeError(error: unknown): string {
  const providerError = error instanceof ModelProviderError ? error : undefined;
  const cause = providerError ? providerError.cause : error;
  const detail = cause && typeof cause === "object" ? cause as { message?: unknown; code?: unknown; status?: unknown; title?: unknown } : null;
  const message = detail ? [detail.message, detail.code, detail.status, detail.title].map(String).join(" ") : String(cause);
  const gpuQuota = /quota|GPU duration/i.test(message) || /\(\d+s requested vs\. \d+s left\)/i.test(message);
  if (gpuQuota || /too many|rate.limit|\b429\b/i.test(message)) {
    console.warn("TRELLIS quota or rate limit", { stage: providerError?.stage ?? "unknown" });
    return (gpuQuota ? "Hugging Face báo hết lượt GPU." : "Hugging Face báo quá nhiều yêu cầu.") + quotaDetail(message);
  }
  if (/too large/i.test(message)) return "Mô hình tạo ra quá lớn để lưu.";
  if (providerError) {
    const status = message.match(/model download HTTP ([1-5][0-9]{2})/)?.[1];
    const step = providerStages[providerError.stage];
    console.warn("TRELLIS step failed", { stage: providerError.stage, ...(status ? { status } : {}), cause: logSafe(message) });
    return step + " không thành công" + (status ? " (HTTP " + status + ")" : "") + "." +
      (providerError.stage === "generate" || providerError.stage === "download" ? " Lượt GPU có thể đã bị trừ." : "");
  }
  return "Không thể hoàn tất hoặc lưu mô hình 3D. Kiểm tra log backend trước khi thử lại.";
}

export type ModelState = { status: "none" | "processing" | "succeeded" | "failed"; bytes: number; message: string | null };

export function modelState(image: ImageDocument): ModelState {
  const model = image.model3d;
  if (!model?.status) return { status: "none", bytes: 0, message: null };
  const bytes = model.bytes ?? 0;
  if (model.status === "processing" && Date.now() - (model.startedAt?.getTime() ?? 0) > STALE_AFTER_MS)
    return { status: "failed", bytes, message: "Lần tạo trước bị gián đoạn. Bạn có thể thử lại." };
  return { status: model.status, bytes, message: model.error ?? null };
}

export class ModelService {
  private active = false;
  constructor(
    private registry: StorageRegistry,
    private imageStorageDir: string,
    private jwtSecret: string,
    private generate?: ModelGenerator,
  ) {}

  /** Starts one generation in the background. A running or finished model is returned as is. */
  async create(image: ImageDocument, regenerate: boolean): Promise<ModelState> {
    const state = modelState(image);
    if (state.status === "processing" || (state.status === "succeeded" && !regenerate)) return state;
    if (!this.generate) throw new AppError(503, "MODEL_NOT_CONFIGURED", "Chưa cấu hình tạo mô hình 3D trong backend.");
    if (this.active) throw new AppError(429, "MODEL_BUSY", "Đang có một mô hình được tạo. Vui lòng chờ hoàn tất.");
    this.active = true;
    try {
      const count = await ImageModel.countDocuments({ userId: image.userId, deletedAt: null, _id: { $ne: image._id }, "model3d.bytes": { $gt: 0 } });
      if (count >= MAX_MODELS_PER_USER)
        throw new AppError(429, "MODEL_LIMIT", `Bạn đã đạt tối đa ${MAX_MODELS_PER_USER} mô hình 3D. Hãy xóa bớt ảnh có mô hình.`);
      const bytes = state.bytes;
      await ImageModel.updateOne({ _id: image._id }, { $set: { model3d: { status: "processing", bytes, startedAt: new Date(), error: null } } });
      void this.run(image, this.generate).finally(() => { this.active = false; });
      return { status: "processing", bytes, message: null };
    } catch (error) { this.active = false; throw error; }
  }

  private async run(image: ImageDocument, generate: ModelGenerator) {
    const id = String(image._id);
    try {
      const stream = await this.registry.forObject(image.storage).openRead(image.storage);
      const chunks: Buffer[] = [];
      for await (const chunk of stream) chunks.push(Buffer.from(chunk));
      const generated = await generate(Buffer.concat(chunks), "image/" + image.format);
      const model = Buffer.isBuffer(generated) ? generated : generated.glb;
      const preview = Buffer.isBuffer(generated) ? null : generated.preview;
      if (!isGlb(model) || model.length > MAX_MODEL_BYTES) throw new Error("invalid model");
      const path = modelPath(this.imageStorageDir, id);
      const temporary = path + "." + randomUUID() + ".tmp";
      await mkdir(dirname(path), { recursive: true });
      try {
        await writeFile(temporary, model);
        await rename(temporary, path);
      } finally { await rm(temporary, { force: true }); }
      const previewPath = modelPreviewPath(this.imageStorageDir, id);
      await rm(previewPath, { force: true }).catch(() => undefined);
      if (preview) {
        const previewTemporary = previewPath + "." + randomUUID() + ".tmp";
        try {
          await writeFile(previewTemporary, preview, { mode: 0o600 });
          await rename(previewTemporary, previewPath);
        } catch {
          // A preview is optional and does not invalidate the GLB.
        } finally {
          await rm(previewTemporary, { force: true }).catch(() => undefined);
        }
      }
      await ImageModel.updateOne({ _id: image._id }, { $set: { "model3d.status": "succeeded", "model3d.bytes": model.length } });
    } catch (error) {
      const message = safeError(error);
      console.warn("3D model generation failed", { reason: message });
      await ImageModel.updateOne({ _id: image._id }, { $set: { "model3d.status": "failed", "model3d.error": message } }).catch(() => undefined);
    }
  }

  /** The caller has already checked ownership (or the share token). */
  async open(image: ImageDocument) {
    const path = modelPath(this.imageStorageDir, String(image._id));
    const size = image.model3d?.bytes ? await stat(path).then((s) => s.size, () => 0) : 0;
    if (!size) throw new AppError(404, "MODEL_NOT_FOUND", "Ảnh này chưa có mô hình 3D.");
    return { stream: createReadStream(path), size };
  }

  async openPreview(image: ImageDocument) {
    const path = modelPreviewPath(this.imageStorageDir, String(image._id));
    const size = image.model3d?.status === "succeeded" ? await stat(path).then(file => file.size, () => 0) : 0;
    if (!size) throw new AppError(404, "MODEL_PREVIEW_NOT_FOUND", "Chưa có ảnh đầu vào 3D để đối chiếu.");
    return { stream: createReadStream(path), size };
  }

  async share(image: ImageDocument) {
    if (!image.model3d?.bytes) throw new AppError(404, "MODEL_NOT_FOUND", "Ảnh này chưa có mô hình 3D.");
    const expiresAt = Math.floor(Date.now() / 1000) + SHARE_SECONDS;
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(String(image._id))
      .setAudience(SHARE_AUDIENCE)
      .setExpirationTime(expiresAt)
      .sign(Buffer.from(this.jwtSecret, "utf8"));
    return { token, expiresAt: new Date(expiresAt * 1000) };
  }

  async openShared(token: string) {
    let id: string | undefined;
    try {
      const { payload } = await jwtVerify(token, Buffer.from(this.jwtSecret, "utf8"), { algorithms: ["HS256"], audience: SHARE_AUDIENCE, requiredClaims: ["exp", "sub"] });
      id = payload.sub;
    } catch {
      throw new AppError(404, "NOT_FOUND", "Liên kết đã hết hạn hoặc không hợp lệ.");
    }
    const image = await ImageModel.findOne({ _id: id, deletedAt: null });
    if (!image) throw new AppError(404, "NOT_FOUND", "Liên kết đã hết hạn hoặc không hợp lệ.");
    return this.open(image);
  }
}
