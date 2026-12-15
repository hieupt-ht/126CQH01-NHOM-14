import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";
import mongoose, { Types } from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { createApp } from "../../src/app.js";
import { createDeclaredIndexes, ImageModel } from "../../src/models/index.js";
import { chainGenerators, isGlb, ModelService, safeError, stabilityGenerator } from "../../src/modules/model3d/model3d.js";
import { StorageRegistry, type ImageStorage } from "../../src/storage/storage.js";

function glb() {
  const bytes = Buffer.alloc(24);
  bytes.write("glTF", 0); bytes.writeUInt32LE(2, 4); bytes.writeUInt32LE(24, 8);
  return bytes;
}

test("isGlb accepts only a complete binary glTF 2", () => {
  assert.equal(isGlb(glb()), true);
  assert.equal(isGlb(glb().subarray(0, 22)), false);
  assert.equal(isGlb(Buffer.from("<html>not a model</html>")), false);
});

test("quota errors show the seconds and waiting time Hugging Face reported", () => {
  assert.equal(
    safeError({ message: "You have exceeded your ZeroGPU quota (120s requested vs. 80s left). Try again in 23:59:44. Authenticate" }),
    "Hugging Face báo hết lượt GPU. Cần 120 giây GPU, còn 80 giây. Thử lại sau 23 giờ 59 phút.",
  );
  assert.equal(safeError(new Error("You have exceeded your ZeroGPU quota")), "Hugging Face báo hết lượt GPU. Vui lòng thử lại sau.");
});

test("backup generator runs only after the first one failed", async () => {
  const order: string[] = [];
  const bad = async () => { order.push("hf"); throw new Error("You have exceeded your ZeroGPU quota"); };
  const good = async () => { order.push("stability"); return glb(); };
  const ok = chainGenerators([bad, good])!;
  assert.equal(isGlb(await ok(Buffer.from("x"), "image/png")), true);
  assert.deepEqual(order, ["hf", "stability"]);
  order.length = 0;
  const first = chainGenerators([good, bad])!;
  await first(Buffer.from("x"), "image/png");
  assert.deepEqual(order, ["stability"]);
  const failing = chainGenerators([bad, async () => { throw new Error("stability status 402"); }])!;
  await assert.rejects(failing(Buffer.from("x"), "image/png"), (error: Error) =>
    safeError(error).includes("hết lượt GPU") && safeError(error).includes("dự phòng"));
  assert.equal(chainGenerators([]), undefined);
});

test("Stability generator sends the key as a header and keeps provider text out of errors", async () => {
  let seen: { url: string; auth: string | null } | undefined;
  const reply = (status: number, body: BodyInit) => (async (url: URL | RequestInfo, init?: RequestInit) => {
    seen = { url: String(url), auth: new Headers(init?.headers).get("authorization") };
    return new Response(body, { status });
  }) as typeof fetch;
  const model = await stabilityGenerator("sk-test", reply(200, new Uint8Array(glb())))(Buffer.from("x"), "image/png");
  assert.equal(isGlb(model), true);
  assert.equal(seen?.url, "https://api.stability.ai/v2beta/3d/stable-fast-3d");
  assert.equal(seen?.auth, "Bearer sk-test");
  await assert.rejects(stabilityGenerator("sk-test", reply(402, "secret provider text"))(Buffer.from("x"), "image/png"),
    (error: Error) => error.message === "stability status 402");
});

test("3D model: owner scoped generation, file and AR share link", { timeout: 240000 }, async () => {
  const repl = await MongoMemoryReplSet.create({ binary: { version: "8.2.6" }, replSet: { count: 1 } });
  const temp = await mkdtemp(join(tmpdir(), "flux-model-"));
  const origin = "http://localhost:5173", jwtSecret = "isolated-model3d-test-secret-at-least-32-bytes";
  let server: ReturnType<ReturnType<typeof createApp>["listen"]> | undefined;
  try {
    await mongoose.connect(repl.getUri("flux_model3d_test"));
    await createDeclaredIndexes();
    const storage = { openRead: async () => Readable.from([Buffer.from("source")]) } as unknown as ImageStorage;
    const registry = new StorageRegistry(new Map([["test:isolated", storage]]));
    let calls = 0, fail = false;
    const models = new ModelService(registry, join(temp, "images"), jwtSecret, async () => {
      calls++;
      if (fail) throw new Error("You have exceeded your ZeroGPU quota");
      return glb();
    });
    server = createApp({ frontendOrigin: origin, jwtSecret }, { models, registry }).listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const base = "http://127.0.0.1:" + address.port + "/api/v1";

    async function account(email: string) {
      const post = (path: string, body: object) => fetch(base + path, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify(body) });
      await post("/auth/register", { displayName: "Model test", email, password: "isolated-test-password" });
      const login = await post("/auth/login", { email, password: "isolated-test-password" });
      const data = await login.json() as { data: { user: { id: string }; csrfToken: string } };
      const headers = { Origin: origin, Cookie: login.headers.get("set-cookie")!.split(";")[0], "Content-Type": "application/json" };
      return { id: data.data.user.id, headers: { ...headers, "X-CSRF-Token": data.data.csrfToken } as Record<string, string> };
    }
    const owner = await account("owner@example.test"), other = await account("other@example.test");
    const image = await ImageModel.create({
      userId: owner.id, generationId: new Types.ObjectId(), title: "x", width: 1, height: 1, format: "png", bytes: 6,
      storage: { provider: "test", accountAlias: "isolated", key: "k", deliveryMode: "private" },
    });
    const url = base + "/images/" + image._id + "/model";
    const call = (who: typeof owner, path = "", method = "GET", body?: object) =>
      fetch(url + path, { method, headers: who.headers, body: body ? JSON.stringify(body) : undefined });
    const state = async () => ((await (await call(owner)).json()) as { data: { status: string; message: string | null } }).data;
    const settle = async () => { let s = await state(); for (let i = 0; s.status === "processing" && i < 200; i++) { await new Promise((r) => setTimeout(r, 10)); s = await state(); } return s; };

    assert.equal((await state()).status, "none");
    assert.equal((await call(owner, "/share", "POST", {})).status, 404);
    assert.equal((await call(other, "", "POST", {})).status, 404);
    assert.equal((await fetch(url, { method: "POST", headers: { ...owner.headers, "X-CSRF-Token": "" }, body: "{}" })).status, 403);
    assert.equal(calls, 0);

    assert.equal((await call(owner, "", "POST", {})).status, 202);
    assert.equal((await settle()).status, "succeeded");
    await call(owner, "", "POST", {});
    assert.equal(calls, 1, "a finished model is not generated again without regenerate");
    const detail = await (await fetch(base + "/images/" + image._id, { headers: owner.headers })).json() as { data: { model3d: string } };
    assert.equal(detail.data.model3d, "succeeded");

    const file = await call(owner, "/file");
    assert.equal(file.headers.get("content-type"), "model/gltf-binary");
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), glb());
    assert.equal((await call(other, "/file")).status, 404);
    assert.equal((await call(other, "/share", "POST", {})).status, 404);

    const { data } = await (await call(owner, "/share", "POST", {})).json() as { data: { token: string; expiresAt: string } };
    assert.ok(Date.parse(data.expiresAt) > Date.now());
    const shared = await fetch(base + "/ar/" + data.token + "/model.glb");
    assert.equal(shared.status, 200);
    assert.deepEqual(Buffer.from(await shared.arrayBuffer()), glb());
    assert.equal((await fetch(base + "/ar/" + data.token.slice(0, -2) + "xx/model.glb")).status, 404);

    fail = true;
    await call(owner, "", "POST", { regenerate: true });
    const failed = await settle();
    assert.equal(failed.status, "failed");
    assert.match(failed.message!, /hết lượt GPU/);
    assert.equal((await call(owner, "/file")).status, 200, "a failed retry keeps the previous model");
    assert.deepEqual(await readdir(join(temp, "models")), [image._id + ".glb"]);

    await ImageModel.updateOne({ _id: image._id }, { $set: { deletedAt: new Date() } });
    assert.equal((await fetch(base + "/ar/" + data.token + "/model.glb")).status, 404);
  } finally {
    server?.close();
    await mongoose.disconnect();
    await repl.stop();
    await rm(temp, { recursive: true, force: true });
  }
});
