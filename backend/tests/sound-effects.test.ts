import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
    const body = JSON.parse(String(options?.body));
    assert.match(body.text, /một tiếng meo tự nhiên của mèo/i);
    assert.match(body.text, /No human voices.*background music/);
    assert.equal(body.prompt_influence, 0.85);
    assert.equal(body.model_id, "eleven_text_to_sound_v3");
    assert.equal(body.duration_seconds, 1);
    return new Response(new Uint8Array(audio), { status: 200 });
  };
  const output = await addSoundEffects("test-only", video, "Một tiếng meo tự nhiên của mèo", 1, transport);
  assert.equal(calls, 1);
  const streams = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries",
    "stream=codec_type,duration", "-of", "json", "pipe:0"], { input: output, encoding: "utf8" })).streams;
  assert.deepEqual(streams.map((stream: { codec_type: string }) => stream.codec_type), ["video", "audio"]);
  assert.ok(Math.abs(Number(streams[0].duration) - Number(streams[1].duration)) < 0.1);

  const longerVideo = execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i",
    "color=s=64x64:d=4.5", "-c:v", "mpeg4", "-movflags", "frag_keyframe+empty_moov", "-f", "mp4", "pipe:1"]);
  const recorded = await addSoundEffects("", longerVideo, "Tiếng mèo kêu tự nhiên", 4.5,
    async () => { assert.fail("The recording should not call ElevenLabs"); },
    { kind: "scene", startSeconds: 0.4 });
  const folder = mkdtempSync(join(tmpdir(), "flux-sound-test-"));
  try {
    const path = join(folder, "recorded.mp4");
    writeFileSync(path, recorded);
    const recordedStreams = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries",
      "stream=codec_type,duration", "-of", "json", path], { encoding: "utf8" })).streams;
    assert.deepEqual(recordedStreams.map((stream: { codec_type: string }) => stream.codec_type), ["video", "audio"]);
    assert.ok(Math.abs(Number(recordedStreams[0].duration) - Number(recordedStreams[1].duration)) < 0.1, JSON.stringify(recordedStreams));
    const initialSound = execFileSync("ffmpeg", ["-v", "error", "-i", path, "-map", "0:a:0",
      "-t", "0.25", "-ac", "1", "-ar", "8000", "-f", "s16le", "pipe:1"]);
    assert.equal(initialSound.length, 4000);
    for (let offset = 0; offset < initialSound.length; offset += 2) {
      assert.ok(Math.abs(initialSound.readInt16LE(offset)) <= 32, "Audio must be inaudible before the cue");
    }
    const cueSound = execFileSync("ffmpeg", ["-v", "error", "-ss", "0.4", "-i", path, "-map", "0:a:0",
      "-t", "0.5", "-ac", "1", "-ar", "8000", "-f", "s16le", "pipe:1"]);
    let hasAudibleCue = false;
    for (let offset = 0; offset < cueSound.length; offset += 2) {
      if (Math.abs(cueSound.readInt16LE(offset)) > 32) hasAudibleCue = true;
    }
    assert.ok(hasAudibleCue, "Audio must contain the recorded cue");
  } finally {
    rmSync(folder, { recursive: true });
  }
  const wind = await addSoundEffects("", video, "Tiếng gió nhẹ tự nhiên", 1,
    async () => { assert.fail("Wind synthesis should not call ElevenLabs"); });
  assert.ok(wind.length > video.length);

  const music = await addSoundEffects("test-only", video, "Piano nhẹ", 1, async (url, options) => {
    assert.match(String(url), /^https:\/\/api\.elevenlabs\.io\/v1\/music\?/);
    const body = JSON.parse(String(options?.body));
    assert.equal(body.force_instrumental, true);
    assert.equal(body.music_length_ms, 3000);
    return new Response(new Uint8Array(audio), { status: 200 });
  }, { kind: "music", volume: 0.2 });
  const musicStreams = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries",
    "stream=codec_type,duration", "-of", "json", "pipe:0"], { input: music, encoding: "utf8" })).streams;
  assert.ok(Math.abs(Number(musicStreams[0].duration) - Number(musicStreams[1].duration)) < 0.1);
  const silent = execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono",
    "-t", "1", "-f", "mp3", "pipe:1"]);
  await assert.rejects(addSoundEffects("test-only", video, "Piano nhẹ", 1,
    async () => new Response(new Uint8Array(silent)), { kind: "music", volume: 0.2 }), /gần như im lặng/);
});
