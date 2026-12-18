import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { AppError } from "../../errors/app-error.js";

const ffmpeg = promisify(execFile);
export async function addSoundEffects(apiKey: string, video: Buffer, prompt: string, seconds: number, transport: typeof fetch = fetch) {
  const folder = await mkdtemp(join(tmpdir(), "flux-sound-"));
  try {
    await ffmpeg("ffmpeg", ["-version"], { timeout: 5000, windowsHide: true });
    const response = await transport("https://api.elevenlabs.io/v1/sound-generation?output_format=mp3_44100_128", {
      method: "POST",
      headers: { "xi-api-key": apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({ text: prompt, duration_seconds: Math.max(0.5, Math.min(5, seconds)) }),
      signal: AbortSignal.timeout(60000),
    });
    if (!response.ok || !response.body) throw new AppError(503, "SOUND_PROVIDER_FAILED", "Không tạo được hiệu ứng âm thanh. Video gốc vẫn sử dụng được.");
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > 2 * 1024 * 1024) throw new Error("Sound exceeds size limit");
      chunks.push(Buffer.from(chunk));
    }
    const source = join(folder, "source.mp4");
    const track = join(folder, "track.mp3");
    const output = join(folder, "result.mp4");
    await Promise.all([writeFile(source, video), writeFile(track, Buffer.concat(chunks))]);
    await ffmpeg("ffmpeg", ["-nostdin", "-v", "error", "-i", source, "-i", track, "-map", "0:v:0",
      "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-af", "apad", "-shortest", "-movflags", "+faststart", output],
    { timeout: 45000, windowsHide: true });
    return readFile(output);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
