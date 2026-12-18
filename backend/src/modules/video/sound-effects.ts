import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { AppError } from "../../errors/app-error.js";

const ffmpeg = promisify(execFile);
export type SoundOptions = { kind: "scene" | "music"; startSeconds?: number; volume?: number };
export const isRecordedMeow = (prompt: string) => /^tiếng mèo kêu tự nhiên[.!]?$/iu.test(prompt.trim());
export const isSimpleWind = (prompt: string) => /^tiếng gió nhẹ tự nhiên[.!]?$/iu.test(prompt.trim());

export async function addSoundEffects(apiKey: string, video: Buffer, prompt: string, seconds: number, transport: typeof fetch = fetch, options?: SoundOptions) {
  const folder = await mkdtemp(join(tmpdir(), "flux-sound-"));
  try {
    await ffmpeg("ffmpeg", ["-version"], { timeout: 5000, windowsHide: true });
    const music = options?.kind === "music";
    const recordedMeow = !music && isRecordedMeow(prompt);
    const simpleWind = !music && isSimpleWind(prompt);
    const source = join(folder, "source.mp4");
    const track = join(folder, recordedMeow ? "track.ogg" : simpleWind ? "track.wav" : "track.mp3");
    const output = join(folder, "result.mp4");
    await writeFile(source, video);
    const { stdout } = await ffmpeg("ffprobe", ["-v", "error", "-select_streams", "v:0",
      "-show_entries", "stream=duration:format=duration", "-of", "json", source],
    { timeout: 5000, windowsHide: true });
    const metadata = JSON.parse(stdout);
    const duration = [metadata.streams?.[0]?.duration, metadata.format?.duration, seconds]
      .map(Number).find(value => Number.isFinite(value) && value > 0) ?? 3.5;
    const start = music ? 0 : (options?.startSeconds ?? (recordedMeow ? 0.2 : 0));
    if (start >= duration) throw new AppError(400, "SOUND_START_INVALID", "Mốc bắt đầu âm thanh phải nằm trong video.");
    if (simpleWind) {
      // Filtered noise produces a continuous breeze without a vocal source.
      const length = Math.max(0.01, duration - start);
      await ffmpeg("ffmpeg", ["-nostdin", "-v", "error", "-f", "lavfi", "-i",
        `anoisesrc=color=pink:amplitude=0.22:duration=${length}`, "-af",
        "highpass=f=90,lowpass=f=1200,tremolo=f=0.6:d=0.35,afade=t=in:d=0.15",
        "-ac", "1", track], { timeout: 5000, windowsHide: true });
    } else {
      const trackBytes = recordedMeow
        ? await readFile(new URL("./cat-meow.ogg", import.meta.url))
        : await generateSound(apiKey, prompt, duration - start, transport, music);
      await writeFile(track, trackBytes);
    }
    const fade = Math.min(0.35, duration / 4);
    let musicGain = 0;
    if (music) {
      const { stderr } = await ffmpeg("ffmpeg", ["-nostdin", "-hide_banner", "-i", track,
        "-t", String(duration), "-af", "volumedetect", "-f", "null", "-"],
      { timeout: 5000, windowsHide: true });
      const mean = Number(/mean_volume:\s*(-?[\d.]+) dB/.exec(stderr)?.[1]);
      const peak = Number(/max_volume:\s*(-?[\d.]+) dB/.exec(stderr)?.[1]);
      if (!Number.isFinite(mean) || !Number.isFinite(peak) || mean < -60 || peak < -45)
        throw new AppError(422, "MUSIC_TOO_QUIET", "Bản nhạc nhận được gần như im lặng. Hãy đổi gợi ý và thử lại.");
      musicGain = Math.min(-18 - mean, -1 - peak, 36);
    }
    // A short animal recording can repeat with a natural pause so the rest of the clip does not become silent.
    const sceneTrack = recordedMeow
      ? "aresample=44100,apad=whole_dur=1.55,atrim=duration=1.55,aloop=loop=-1:size=68355,"
      : "";
    const filter = music
      ? `volume=${musicGain}dB,volume=${options?.volume ?? 0.2},apad,atrim=duration=${duration},afade=t=in:d=${fade},afade=t=out:st=${duration - fade}:d=${fade}`
      : `${sceneTrack}adelay=${Math.round(start * 1000)}:all=1,apad,atrim=duration=${duration},afade=t=out:st=${duration - fade}:d=${fade}`;
    await ffmpeg("ffmpeg", ["-nostdin", "-v", "error", "-i", source, "-i", track, "-map", "0:v:0",
      "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-af", filter, "-shortest", "-movflags", "+faststart", output],
    { timeout: 45000, windowsHide: true });
    return readFile(output);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

async function generateSound(apiKey: string, prompt: string, seconds: number, transport: typeof fetch, music: boolean) {
  const endpoint = music ? "music" : "sound-generation";
  const response = await transport(`https://api.elevenlabs.io/v1/${endpoint}?output_format=mp3_44100_128`, {
    method: "POST",
    headers: { "xi-api-key": apiKey, "Content-Type": "application/json" },
    body: JSON.stringify(music ? {
      prompt: `Soft instrumental background music for a short video, gentle from the first beat. ${prompt.trim()}`,
      music_length_ms: Math.max(3000, Math.ceil(seconds * 1000)),
      force_instrumental: true,
    } : {
      text: `Isolated real-world sound recording of ${prompt.trim()}. No human voices, speech, laughter, singing, or background music.`,
      model_id: "eleven_text_to_sound_v3",
      prompt_influence: 0.85,
      duration_seconds: Math.max(0.5, Math.min(5, seconds)),
    }),
    signal: AbortSignal.timeout(60000),
  });
  if (music && [401, 402, 403].includes(response.status))
    throw new AppError(503, "MUSIC_UNAVAILABLE", "ElevenLabs từ chối yêu cầu nhạc nền. Kiểm tra quyền Music API và gói tài khoản.");
  if (!response.ok || !response.body) throw new AppError(503, "SOUND_PROVIDER_FAILED", "Không tạo được âm thanh. Video gốc vẫn sử dụng được.");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 2 * 1024 * 1024) throw new Error("Sound exceeds size limit");
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}
