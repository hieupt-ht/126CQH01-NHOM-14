import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { GoogleGenAI } from "@google/genai";
import { groupVideosByImage, requestMotionSuggestion, requestVideo, safeVideoError, validateWanVideoUrl, requestWanVideo } from "../src/modules/video/video.js";

test("video errors explain permission and quota without exposing provider details", () => {
  assert.match(safeVideoError({ status: 403, message: "secret" }), /quyền truy cập/);
  assert.match(safeVideoError({ status: 429, message: "secret" }), /quota/);
  assert.doesNotMatch(safeVideoError({ status: 500, message: "secret" }), /secret/);
  assert.match(safeVideoError(new Error("network")), /Chưa xác định/);
});

test("motion suggestion sends the original prompt and returns editable text", async () => {
  let calls = 0; let body: any;
  const server = createServer(async (req, res) => {
    calls++; let json = ""; for await (const chunk of req) json += chunk; body = JSON.parse(json);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ id: "demo", status: "completed", model: "test", object: "interaction", steps: [{ type: "model_output", content: [{ type: "text", text: "Tóc bay nhẹ trong gió." }] }] }));
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  try {
    const addr = server.address(); if (!addr || typeof addr === "string") throw new Error("missing port");
    const ai = new GoogleGenAI({ apiKey: "test-key", httpOptions: { baseUrl: `http://127.0.0.1:${addr.port}` } });
    assert.equal(await requestMotionSuggestion(ai, "Cô gái bên sông"), "Tóc bay nhẹ trong gió.");
    assert.equal(calls, 1); assert.equal(body.input, "Cô gái bên sông");
    assert.equal(body.model, "gemini-3.1-flash-lite");
    assert.equal(body.generation_config.thinking_level, "minimal");
    assert.equal(body.generation_config.max_output_tokens, 512);
    const image = Buffer.from("fixture");
    await requestMotionSuggestion(ai, "Một chú mèo", { motionPrompt: "Mèo há miệng", image, mime: "image/png", durationSeconds: 4.5 });
    assert.equal(body.input[0].data, image.toString("base64"));
    assert.equal(body.input[0].mime_type, "image/png");
    assert.equal(JSON.parse(body.input[1].text).motionPrompt, "Mèo há miệng");
    assert.match(body.system_instruction, /Tiếng mèo kêu tự nhiên/);
    assert.match(body.system_instruction, /Không diễn giải động vật há miệng/);
    await requestMotionSuggestion(ai, "Một chú mèo", { image, mime: "image/png", durationSeconds: 4.5 });
    assert.equal(body.input[0].data, image.toString("base64"));
    assert.deepEqual(JSON.parse(body.input[1].text), { originalPrompt: "Một chú mèo", durationSeconds: 4.5 });
    assert.match(body.system_instruction, /đúng một hành động chính/);
    await requestMotionSuggestion(ai, "Mèo phi hành gia", {
      image, mime: "image/png", durationSeconds: 4.5, motionPrompt: "Lơ lửng trong không gian",
      musicVariation: "Piano nhẹ", imageStyle: "tet",
    });
    assert.match(body.system_instruction, /nhạc nền không lời/);
    assert.equal(JSON.parse(body.input[1].text).previousSuggestion, "Piano nhẹ");
    assert.equal(JSON.parse(body.input[1].text).imageStyle, "tet");
    assert.match(body.system_instruction, /tet là Tết Việt Nam/);


  } finally { server.close(); }
});

test("Gemini video request sends image and prompt once to a simulated HTTP provider", async () => {
  let calls = 0; let body: any;
  const video = Buffer.concat([Buffer.alloc(4), Buffer.from("ftyp"), Buffer.from("isom")]);
  const server = createServer(async (req, res) => {
    calls++; let json = ""; for await (const c of req) json += c; body = JSON.parse(json);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ id: "demo", status: "completed", model: "test", object: "interaction", steps: [{ type: "model_output", content: [{ type: "video", mime_type: "video/mp4", data: video.toString("base64") }] }] }));
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  try {
    const addr = server.address(); if (!addr || typeof addr === "string") throw new Error("missing port");
    const ai = new GoogleGenAI({ apiKey: "test-key", httpOptions: { baseUrl: `http://127.0.0.1:${addr.port}`, retryOptions: { attempts: 1 }, timeout: 5000 } });
    assert.deepEqual(await requestVideo(ai, "test", Buffer.from("sample"), "image/png", "Gió thổi"), video);
    assert.equal(calls, 1); assert.equal(body.input[0].mime_type, "image/png"); assert.equal(body.input[1].text, "Gió thổi");
    assert.equal(body.response_format.duration, "3s");
  } finally { server.close(); }
});
test("SDK does not retry a failed paid request", async () => {
  let calls = 0;
  const server = createServer((_req, res) => { calls++; res.writeHead(503, { "Content-Type": "application/json" }); res.end(JSON.stringify({ error: { message: "unavailable", code: 503 } })); });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  try {
    const addr = server.address(); if (!addr || typeof addr === "string") throw new Error("missing port");
    const ai = new GoogleGenAI({ apiKey: "test-key", httpOptions: { baseUrl: `http://127.0.0.1:${addr.port}`, retryOptions: { attempts: 1 }, timeout: 5000 } });
    await assert.rejects(requestVideo(ai, "test", Buffer.from("sample"), "image/png", "motion"));
    assert.equal(calls, 1);
  } finally { server.close(); }
});

test("Wan output only permits files from the chosen Space", () => {
  assert.equal(validateWanVideoUrl("https://zerogpu-aoti-wan2-2-fp8da-aoti-faster.hf.space/gradio_api/file/output.mp4").hostname, "zerogpu-aoti-wan2-2-fp8da-aoti-faster.hf.space");
  assert.equal(validateWanVideoUrl("https://zerogpu-aoti-wan2-2-fp8da-aoti-faster.hf.space/gradio_api/file=/tmp/output.mp4").hostname, "zerogpu-aoti-wan2-2-fp8da-aoti-faster.hf.space");
  for (const url of ["http://localhost/gradio_api/file/x", "https://example.com/gradio_api/file/x", "https://zerogpu-aoti-wan2-2-fp8da-aoti-faster.hf.space/other"]) assert.throws(() => validateWanVideoUrl(url));
});

test("Wan adapter sends image and prompt once and validates video", async () => {
  const expected = Buffer.concat([Buffer.alloc(4), Buffer.from("ftyp"), Buffer.from("isom")]);
  let calls = 0; let closed = false;
  const result = await requestWanVideo("hf_test", Buffer.from("sample"), "image/png", "hair moves", async () => ({
    predict: async (path, args) => { calls++; assert.equal(path, "/generate_video"); assert.equal(args.prompt, "hair moves"); assert.equal(args.duration_seconds, 5); assert.ok(args.input_image instanceof Blob); return {data:[{url:"https://zerogpu-aoti-wan2-2-fp8da-aoti-faster.hf.space/gradio_api/file/output.mp4"}]}; },
    close: () => { closed = true; },
  }), async () => new Response(expected), 5);
  assert.deepEqual(result, expected); assert.equal(calls, 1); assert.equal(closed, true);
});

test("videos are grouped per source image, oldest first, with content only for saved videos", () => {
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 11, 8, minute));
  const id = (n: number) => String(n).repeat(64).slice(0, 64);
  const grouped = groupVideosByImage([
    { _id: id(2), imageId: "img-a", status: "processing", prompt: "b", durationSeconds: 2, bytes: undefined, createdAt: at(5) },
    { _id: id(1), imageId: "img-a", status: "succeeded", prompt: "a", durationSeconds: 3.5, bytes: 1200, createdAt: at(1) },
    { _id: id(3), imageId: "img-b", status: "succeeded", prompt: "c", durationSeconds: 1, bytes: 0, createdAt: at(2) },
    { _id: id(4), imageId: "img-a", status: "temporary", prompt: "d", durationSeconds: 1, createdAt: at(6) },
  ]);
  assert.deepEqual([...grouped.keys()].sort(), ["img-a", "img-b"]);
  const a = grouped.get("img-a")!;
  assert.deepEqual(a.map(video => video.id), [id(1), id(2), id(4)]);
  assert.equal(a[0].contentUrl, `/api/v1/video-experiment/${id(1)}/content`);
  assert.equal(a[1].contentUrl, null);
  assert.equal(a[1].status, "processing");
  assert.equal(a[2].contentUrl, `/api/v1/video-experiment/${id(4)}/content`);
  assert.equal(grouped.get("img-b")![0].contentUrl, null, "a record without stored bytes has no content");
});
