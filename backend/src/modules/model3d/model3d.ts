import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Client } from "@gradio/client";
import { jwtVerify, SignJWT } from "jose";
import { AppError } from "../../errors/app-error.js";
import { ImageModel } from "../../models/index.js";
import type { ImageDocument } from "../../models/image.model.js";
import type { StorageRegistry } from "../../storage/storage.js";

export const MAX_MODEL_BYTES = 40 * 1024 * 1024;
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

/** Binary glTF 2.0 header: magic, version, declared total length. */
export function isGlb(bytes: Buffer): boolean {
  return bytes.length >= 20 && bytes.toString("ascii", 0, 4) === "glTF" &&
    bytes.readUInt32LE(4) === 2 && bytes.readUInt32LE(8) === bytes.length;
}

export type ModelGenerator = (image: Buffer, mime: string) => Promise<Buffer>;

export function trellisGenerator(token: string): ModelGenerator {
  return async (bytes, mime) => {
    const client = await Client.connect(SPACE, { token: token as `hf_${string}` });
    try {
      await client.predict("/start_session", {});
      const prepared = await client.predict("/preprocess_image", { image: new Blob([new Uint8Array(bytes)], { type: mime }) });
      const result = await client.predict("/generate_and_extract_glb", {
        image: (prepared.data as unknown[])[0], multiimages: [], seed: Math.floor(Math.random() * 2 ** 31),
        // Retain more geometry and texture detail while keeping GLBs suitable for mobile.
        mesh_simplify: 0.90, texture_size: 1536,
      });
      const file = (result.data as ({ url?: unknown } | undefined)[])[2];
      const url = new URL(String(file?.url));
      if (url.protocol !== "https:" || url.hostname !== SPACE_HOST) throw new Error("unexpected model URL");
      const response = await fetch(url, { signal: AbortSignal.timeout(60_000), redirect: "error", headers: { Authorization: "Bearer " + token } });
      if (!response.ok || !response.body) throw new Error("model download failed");
      const parts: Buffer[] = [];
      let size = 0;
      for await (const chunk of response.body) {
        size += chunk.length;
        if (size > MAX_MODEL_BYTES) throw new Error("model too large");
        parts.push(Buffer.from(chunk));
      }
      return Buffer.concat(parts);
    } finally { client.close(); }
  };
}

const STABILITY_URL = "https://api.stability.ai/v2beta/3d/stable-fast-3d";
const FALLBACK_FAILED = "[fallback failed]";

/** Stable Fast 3D returns the binary GLB directly. Provider text is never kept, only the status code. */
export function stabilityGenerator(apiKey: string, fetcher: typeof fetch = fetch): ModelGenerator {
  return async (bytes, mime) => {
    const form = new FormData();
    form.set("image", new Blob([new Uint8Array(bytes)], { type: mime }), "image." + (mime.split("/")[1] || "png"));
    const response = await fetcher(STABILITY_URL, {
      method: "POST", body: form, redirect: "error", signal: AbortSignal.timeout(120_000),
      headers: { Authorization: "Bearer " + apiKey, Accept: "model/gltf-binary" },
    });
    if (!response.ok) throw new Error("stability status " + response.status);
    const declared = Number(response.headers.get("content-length") ?? 0);
    if (declared > MAX_MODEL_BYTES) throw new Error("model too large");
    const body = Buffer.from(await response.arrayBuffer());
    if (body.length > MAX_MODEL_BYTES) throw new Error("model too large");
    return body;
  };
}

/** Tries each generator in order. The next one runs only after the previous one failed. */
export function chainGenerators(generators: ModelGenerator[]): ModelGenerator | undefined {
  if (generators.length === 0) return undefined;
  if (generators.length === 1) return generators[0];
  return async (bytes, mime) => {
    let first: unknown;
    for (const generate of generators) {
      try { return await generate(bytes, mime); }
      catch (error) { first ??= error; }
    }
    const message = first instanceof Error ? first.message : typeof first === "object" ? JSON.stringify(first) : String(first);
    throw new Error(message + " " + FALLBACK_FAILED);
  };
}

/** Only the numbers are taken from the provider text; the rest of it is never shown. */
function quotaDetail(message: string): string {
  const seconds = /\((\d+)s requested vs\. (\d+)s left\)/i.exec(message);
  const wait = /try again in (\d+):(\d{2}):\d{2}/i.exec(message);
  const day = /try again in \d+ days?/i.test(message);
  return (seconds ? ` Cần ${seconds[1]} giây GPU, còn ${seconds[2]} giây.` : "") +
    (wait && !day ? ` Thử lại sau ${Number(wait[1])} giờ ${Number(wait[2])} phút.` : " Vui lòng thử lại sau.");
}

export function safeError(error: unknown): string {
  const message = error instanceof Error ? error.message : typeof error === "object" ? JSON.stringify(error) : String(error);
  const backup = message.includes(FALLBACK_FAILED) ? " Dịch vụ dự phòng (Stability) cũng không dùng được." : "";
  if (/quota|exceeded|too many|rate.limit|GPU duration/i.test(message))
    return "Hugging Face báo hết lượt GPU." + quotaDetail(message) + backup;
  if (/too large/i.test(message)) return "Mô hình tạo ra quá lớn để lưu.";
  return "Không nhận được mô hình từ Hugging Face. Lượt GPU có thể đã bị trừ." + backup;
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
      const model = await generate(Buffer.concat(chunks), "image/" + image.format);
      if (!isGlb(model) || model.length > MAX_MODEL_BYTES) throw new Error("invalid model");
      const path = modelPath(this.imageStorageDir, id);
      const temporary = path + "." + randomUUID() + ".tmp";
      await mkdir(dirname(path), { recursive: true });
      try {
        await writeFile(temporary, model);
        await rename(temporary, path);
      } finally { await rm(temporary, { force: true }); }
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
