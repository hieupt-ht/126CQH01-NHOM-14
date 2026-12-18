import type { CloudinaryClient } from "../../services/cloudinary.service.js";
import { AppError } from "../../errors/app-error.js";

// The key is server-generated and deterministic. Signed URLs stay on the server.
export class VideoStorage {
  constructor(private client: CloudinaryClient, private namespace: string, private timeoutMs: number, private transport: typeof fetch = fetch) {}
  private key(id: string) {
    if (!/^[a-f0-9]{64}$/.test(id)) throw new Error("Invalid video ID");
    return `${this.namespace}/videos/${id}`;
  }
  async read(id: string): Promise<Buffer> {
    const url = this.client.url(this.key(id), { resource_type: "video", type: "authenticated", secure: true, sign_url: true });
    const response = await this.transport(url, { signal: AbortSignal.timeout(this.timeoutMs), redirect: "error" });
    if (!response.ok || !response.body) throw new AppError(503, "VIDEO_STORAGE_UNAVAILABLE", "Không đọc được ảnh động đã lưu.");
    const parts: Buffer[] = []; let size = 0;
    for await (const chunk of response.body) { size += chunk.length; if (size > 40 * 1024 * 1024) throw new Error("Video too large"); parts.push(Buffer.from(chunk)); }
    return Buffer.concat(parts);
  }
  async put(id: string, userId: string, bytes: Buffer): Promise<void> {
    if (!/^[a-f0-9]{24}$/i.test(userId) || bytes.length < 12 || bytes.length > 40 * 1024 * 1024 || bytes.toString("ascii", 4, 8) !== "ftyp") throw new Error("Invalid video");
    const publicId = this.key(id);
    try {
      const confirmed = await new Promise<boolean>((resolve, reject) => {
        const stream = this.client.uploader.upload_stream({ resource_type: "video", type: "authenticated", public_id: publicId, overwrite: false, unique_filename: false, timeout: this.timeoutMs, asset_folder: `ai-image-studio/users/${userId}/videos` }, (error, result) => {
          if (error || !result || result.public_id !== publicId) reject(error ?? new Error("Invalid upload result"));
          else resolve(result.existing !== true && result.bytes === bytes.length &&
            result.type === "authenticated" && result.resource_type === "video" && result.format === "mp4");
        });
        stream.on("error", reject); stream.end(bytes);
      });
      if (confirmed) return;
    } catch {
      // Upload outcome may be uncertain; compare the deterministic object, never overwrite it.
    }
    let saved: Buffer;
    try {
      saved = await this.read(id);
    } catch (error) {
      if (!(error instanceof Error) || !["TimeoutError", "AbortError"].includes(error.name)) throw error;
      // Retry only the read after a transient delivery timeout. The upload is never repeated.
      saved = await this.read(id);
    }
    if (!saved.equals(bytes)) throw new AppError(409, "VIDEO_STORAGE_CONFLICT", "Không thể xác minh ảnh động đã lưu.");
  }

  async recover(id: string): Promise<number> {
    const publicId = this.key(id);
    const resource = await this.client.api.resource(publicId, { resource_type: "video", type: "authenticated" });
    if (resource.public_id !== publicId || resource.type !== "authenticated" || resource.resource_type !== "video" ||
        resource.format !== "mp4" || !Number.isSafeInteger(resource.bytes) ||
        resource.bytes < 12 || resource.bytes > 40 * 1024 * 1024) throw new Error("Invalid stored video metadata");
    return resource.bytes;
  }

  async remove(id: string): Promise<void> {
    const result = await this.client.uploader.destroy(this.key(id), {
      resource_type: "video", type: "authenticated", invalidate: true,
    });
    if (!["ok", "not found"].includes(result.result))
      throw new AppError(503, "VIDEO_DELETE_FAILED", "Chưa xóa được ảnh động khỏi kho lưu trữ. Hãy thử lại.");
  }
}
