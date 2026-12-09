import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import mongoose, { Types } from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { createApp } from "../../src/app.js";
import { GenerationModel, ImageModel } from "../../src/models/index.js";
import type { VideoExperiment } from "../../src/modules/video/video.js";

test("motion suggestion enforces session, CSRF and ownership and sends the stored prompt", { timeout: 180000 }, async () => {
  const repl = await MongoMemoryReplSet.create({ binary: { version: "8.2.6" }, replSet: { count: 1 } });
  let server: ReturnType<ReturnType<typeof createApp>["listen"]> | undefined;
  try {
    await mongoose.connect(repl.getUri("motion_suggestion_test"));
    let captured = ""; let calls = 0;
    let listCalls = 0;
    const video = { async suggest(_user: string, prompt: string) { captured = prompt; calls++; return "Lá cây khẽ lay động."; }, async list(user: string, image: string) { listCalls++; return [{ user, image }]; } } as unknown as VideoExperiment;
    const origin = "http://localhost:5173";
    server = createApp({ frontendOrigin: origin, jwtSecret: "motion-test-secret-at-least-32-bytes" }, { video }).listen(0, "127.0.0.1");
    await once(server, "listening");
    const addr = server.address(); assert.ok(addr && typeof addr !== "string");
    const base = `http://127.0.0.1:${addr.port}/api/v1`;
    async function account(email: string) {
      const credentials = { email, password: "test-password-123" };
      const registration = await fetch(base + "/auth/register", { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ ...credentials, displayName: "Test" }) });
      assert.equal(registration.status, 201);
      const registered = await registration.json() as { data: { user: { id: string } } };
      const login = await fetch(base + "/auth/login", { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify(credentials) });
      assert.equal(login.status, 200);
      const data = await login.json() as { data: { csrfToken: string } };
      return { id: new Types.ObjectId(registered.data.user.id), cookie: login.headers.get("set-cookie")!.split(";")[0], csrf: data.data.csrfToken };
    }
    const owner = await account("motion-owner@example.test"), other = await account("motion-other@example.test");
    const job = await GenerationModel.create({ userId: owner.id, requestKey: "test-motion-request", requestFingerprint: "test-fingerprint", originalPrompt: "Cô gái bên sông", submittedPrompt: "test", provider: "test", model: "test", status: "succeeded", quotaReservation: { dateKey: "2026-12-09", userReserved: true, appReserved: true } });
    const image = await ImageModel.create({ userId: owner.id, generationId: job._id, title: "Test", storage: { provider: "test", key: "test", deliveryMode: "private" }, width: 64, height: 64, bytes: 100, format: "png" });
    const request = (user: typeof owner, csrf = user.csrf, body = {}) => fetch(`${base}/images/${image._id}/motion-suggestion`, { method: "POST", headers: { Origin: origin, Cookie: user.cookie, "X-CSRF-Token": csrf, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    assert.equal((await request(owner, "invalid")).status, 403);
    assert.equal((await request(other)).status, 404);
    assert.equal((await request(owner, owner.csrf, { prompt: "override" })).status, 400);
    const response = await request(owner); assert.equal(response.status, 200);
    assert.equal((await response.json() as { data: { suggestion: string } }).data.suggestion, "Lá cây khẽ lay động.");
    assert.equal(captured, "Cô gái bên sông"); assert.equal(calls, 1);
    const list = (user: typeof owner) => fetch(`${base}/images/${image._id}/videos`, { headers: { Origin: origin, Cookie: user.cookie } });
    assert.equal((await list(other)).status, 404);
    const listed = await list(owner); assert.equal(listed.status, 200);
    const items = (await listed.json() as { data: { items: { user: string; image: string }[] } }).data.items;
    assert.equal(items[0].user, String(owner.id)); assert.equal(items[0].image, String(image._id)); assert.equal(listCalls, 1);
  } finally {
    if (server) await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()));
    await mongoose.disconnect(); await repl.stop();
  }
});
