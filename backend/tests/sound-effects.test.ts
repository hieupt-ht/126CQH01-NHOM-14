import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { test } from "node:test";
import { addSoundEffects } from "../src/modules/video/sound-effects.js";

const ffmpegAvailable = spawnSync("ffmpeg", ["-version"]).status === 0 &&
  spawnSync("ffprobe", ["-version"]).status === 0;

test("sound effects adapter muxes a mock audio response into MP4", { skip: !ffmpegAvailable }, async () => {
  const video = execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=s=64x64:d=1",
    "-c:v", "mpeg4", "-movflags", "frag_keyframe+empty_moov", "-f", "mp4", "pipe:1"]);
  const audio = execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "sine=duration=0.5",
    "-f", "mp3", "pipe:1"]);
  let calls = 0;
  const transport: typeof fetch = async (url, options) => {
    calls++;
    assert.match(String(url), /^https:\/\/api\.elevenlabs\.io\/v1\/sound-generation/);
    assert.deepEqual(JSON.parse(String(options?.body)), { text: "Tiếng mưa", duration_seconds: 1 });
    return new Response(new Uint8Array(audio), { status: 200 });
  };
  const output = await addSoundEffects("test-only", video, "Tiếng mưa", 1, transport);
  assert.equal(calls, 1);
  const streams = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries",
    "stream=codec_type,duration", "-of", "json", "pipe:0"], { input: output, encoding: "utf8" })).streams;
  assert.deepEqual(streams.map((stream: { codec_type: string }) => stream.codec_type), ["video", "audio"]);
  assert.ok(Math.abs(Number(streams[0].duration) - Number(streams[1].duration)) < 0.1);
});
