import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";
import mongoose, { Types } from "mongoose";
import sharp from "sharp";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { createApp } from "../../src/app.js";
import {
  createDeclaredIndexes,
  DailyUsageModel,
  GenerationModel,
  ThreadModel,
  UserModel,
} from "../../src/models/index.js";
import { GenerationService } from "../../src/modules/generations/service.js";
import { forkTitle, threadTitleFromPrompt } from "../../src/modules/threads/title.js";
import { StorageRegistry, type ImageStorage } from "../../src/storage/storage.js";

type Account = { id: Types.ObjectId; cookie: string; csrf: string };
type ThreadItem = {
  id: string; title: string; createdAt: string; lastActivityAt: string; activeGenerationId: string | null;
  seedImageId: string | null; forkedFrom: { threadId: string; title?: string } | null; coverImageUrl: string | null;
};
type JobItem = {
  id: string; status: string; threadId: string | null; continuedFromImageId: string | null;
  imageId: string | null; imageDeleted?: boolean;
};

test("thread API: list, read, rename, hide, fork and threadId on generations", { timeout: 240000 }, async (t) => {
  const repl = await MongoMemoryReplSet.create({ binary: { version: "8.2.6" }, replSet: { count: 1 } });
  const temp = await mkdtemp(join(tmpdir(), "flux-threads-api-"));
  let server: ReturnType<ReturnType<typeof createApp>["listen"]> | undefined;
  try {
    await mongoose.connect(repl.getUri("flux_threads_api_test"));
    await createDeclaredIndexes();
    const png = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#224466" } }).png().toBuffer();
    const objects = new Map<string, Buffer>();
    let reads = 0;
    let generateCalls = 0;
    const storage: ImageStorage = {
      async put(key, bytes) {
        objects.set(key, Buffer.from(bytes));
        return { provider: "test", accountAlias: "isolated", key, deliveryMode: "private" };
      },
      async openRead(object) { reads++; return Readable.from(objects.get(object.key)!); },
      async delete(object) { objects.delete(object.key); },
    };
    const service = new GenerationService(
      { async generate() { generateCalls++; return png; } },
      storage,
      { userLimit: 100, appLimit: 1000, cooldownMs: 0, checkpointDir: join(temp, "checkpoints") },
    );
    const origin = "http://localhost:5173";
    server = createApp({ frontendOrigin: origin, jwtSecret: "isolated-threads-api-test-secret-at-least-32-bytes" }, {
      generations: service,
      registry: new StorageRegistry(new Map([["test:isolated", storage]])),
    }).listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const base = "http://127.0.0.1:" + address.port + "/api/v1";

    async function account(email: string): Promise<Account> {
      const registration = await fetch(base + "/auth/register", {
        method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify({ displayName: "Thread API test", email, password: "isolated-test-password" }),
      });
      assert.equal(registration.status, 201);
      const registered = await registration.json() as { data: { user: { id: string } } };
      const login = await fetch(base + "/auth/login", {
        method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify({ email, password: "isolated-test-password" }),
      });
      assert.equal(login.status, 200);
      const logged = await login.json() as { data: { csrfToken: string } };
      return { id: new Types.ObjectId(registered.data.user.id), cookie: login.headers.get("set-cookie")!.split(";")[0], csrf: logged.data.csrfToken };
    }
    const a = await account("threads-a@example.test");
    const b = await account("threads-b@example.test");
    const c = await account("threads-c@example.test");
    function request(path: string, method = "GET", body?: unknown, user: Account = a, csrf: string | null = user.csrf, extra: Record<string, string> = {}) {
      return fetch(base + path, {
        method,
        headers: {
          Origin: origin, Cookie: user.cookie, ...(csrf === null ? {} : { "X-CSRF-Token": csrf }),
          ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...extra,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    }
    let keyNumber = 0;
    const generate = (body: Record<string, unknown>, user: Account = a) =>
      request("/generations", "POST", body, user, user.csrf, { "Idempotency-Key": "threads-api-request-" + keyNumber++ });
    async function drain() {
      for (let i = 0; i < 20 && await GenerationModel.exists({ status: { $in: ["queued", "processing", "saving"] } }); i++)
        await service.runOnce();
      assert.equal(await GenerationModel.exists({ status: { $in: ["queued", "processing", "saving"] } }), null);
    }
    const reserved = async (user: Account) =>
      (await DailyUsageModel.findOne({ scopeType: "user", scopeId: String(user.id) }))?.reservedRequests ?? 0;
    const data = async <T>(response: Response): Promise<T> => (await response.json() as { data: T }).data;
    const contentUrl = (imageId: string) => "/api/v1/images/" + imageId + "/content";

    // Shared fixtures built by the first subtests.
    let firstThread = "";
    let firstJob: JobItem;

    await t.test("POST /generations without threadId returns threadId and lists the thread", async () => {
      const prompt = "Mèo phi hành gia trên mặt trăng";
      const accepted = await generate({ prompt });
      assert.equal(accepted.status, 202);
      firstJob = await data<JobItem>(accepted);
      assert.match(firstJob.threadId ?? "", /^[a-f0-9]{24}$/);
      assert.equal(firstJob.continuedFromImageId, null);
      firstThread = firstJob.threadId!;
      const list = await data<{ items: ThreadItem[]; nextCursor: string | null }>(await request("/threads"));
      assert.equal(list.items.length, 1);
      assert.equal(list.nextCursor, null);
      const [item] = list.items;
      assert.equal(item.id, firstThread);
      assert.equal(item.title, threadTitleFromPrompt(prompt));
      assert.equal(item.activeGenerationId, firstJob.id);
      assert.equal(item.forkedFrom, null);
      assert.equal(item.seedImageId, null);
      assert.equal(item.coverImageUrl, null);
      assert.doesNotMatch(JSON.stringify(list), /userId|hiddenAt|storage/);
      await drain();
      const read = await request("/threads/" + firstThread);
      assert.equal(read.status, 200);
      const thread = await data<ThreadItem>(read);
      assert.equal(thread.activeGenerationId, null);
      firstJob = await data<JobItem>(await request("/generations/" + firstJob.id));
      assert.equal(firstJob.status, "succeeded");
      assert.equal(firstJob.threadId, firstThread);
      assert.equal(thread.coverImageUrl, contentUrl(firstJob.imageId!));
    });

    await t.test("shared snapshots enforce access, freeze the preview and revoke image access", async () => {
      const path = "/threads/" + firstThread + "/share";
      type Preview = { revision: string; preview: { title: string; entries: { prompt: string; imageUrl: string }[] } };
      const original = await data<Preview>(await request(path));
      assert.equal(original.preview.entries[0].imageUrl, contentUrl(firstJob.imageId!));
      assert.equal((await request(path, "GET", undefined, b)).status, 404);
      const invite = { revision: original.revision, mode: "invited", emails: ["threads-b@example.test"] };
      assert.equal((await request(path, "POST", invite, a, null)).status, 403);
      assert.equal((await request(path, "POST", invite, b)).status, 409);
      assert.equal((await request("/threads/" + firstThread, "PATCH", { title: "Tên tạm" })).status, 200);
      assert.equal((await request(path, "POST", invite)).status, 409);
      assert.equal((await request("/threads/" + firstThread, "PATCH", { title: original.preview.title })).status, 200);
      const created = await request(path, "POST", invite);
      assert.equal(created.status, 201);
      const share = await data<{ token: string }>(created);
      const sharedPath = "/shared-threads/" + share.token;
      const sharedImage = sharedPath + "/images/" + firstJob.imageId;
      assert.equal((await fetch(base + sharedPath)).status, 401);
      assert.equal((await request(sharedPath, "GET", undefined, c)).status, 403);
      assert.equal((await request(sharedImage, "GET", undefined, c)).status, 403);
      assert.equal((await request("/threads/" + firstThread, "PATCH", { title: "Tên sau chia sẻ" })).status, 200);
      const invited = await request(sharedPath, "GET", undefined, b);
      assert.equal(invited.status, 200);
      assert.equal(invited.headers.get("cache-control"), "private, no-store");
      const sharedSnapshot = await data<Preview["preview"]>(invited);
      assert.deepEqual(sharedSnapshot, {
        ...original.preview,
        entries: [{ prompt: original.preview.entries[0].prompt, imageUrl: "/api/v1" + sharedImage }],
      });
      assert.equal((await request(sharedPath + "/images/" + new Types.ObjectId(), "GET", undefined, b)).status, 404);
      const content = await request(sharedImage, "GET", undefined, b);
      assert.equal(content.status, 200);
      assert.ok((await content.arrayBuffer()).byteLength > 0);
      assert.equal((await request(path + "?version=" + share.token.split(".")[1], "DELETE")).status, 204);
      assert.equal((await request(sharedImage, "GET", undefined, b)).status, 404);
      assert.equal((await request("/threads/" + firstThread, "PATCH", { title: original.preview.title })).status, 200);
      const published = await request(path, "POST", { revision: original.revision, mode: "link", emails: [] });
      assert.equal(published.status, 201);
      const publicShare = await data<{ token: string }>(published);
      assert.notEqual(publicShare.token, share.token);
      assert.equal((await fetch(base + "/shared-threads/" + publicShare.token)).status, 200);
      assert.equal((await request(path + "?version=" + share.token.split(".")[1], "DELETE")).status, 404);
      assert.equal((await request(path + "?version=" + publicShare.token.split(".")[1], "DELETE")).status, 204);
      const prepared = await request(path, "POST", { ...invite, emails: [] });
      assert.equal(prepared.status, 201);
      const privateShare = await data<{ token: string; invitedCount: number }>(prepared);
      assert.equal(privateShare.invitedCount, 0);
      const privateUrl = "/shared-threads/" + privateShare.token;
      const accessPath = path + "?version=" + privateShare.token.split(".")[1];
      assert.equal((await request(privateUrl)).status, 200);
      assert.equal((await request(privateUrl, "GET", undefined, b)).status, 403);
      const publicAccess = { mode: "link", emails: [] };
      assert.equal((await request(accessPath, "PATCH", publicAccess, b)).status, 404);
      assert.equal((await request(accessPath, "PATCH", publicAccess, a, null)).status, 403);
      const updated = await request(accessPath, "PATCH", publicAccess);
      assert.equal(updated.status, 200);
      assert.equal((await data<{ token: string }>(updated)).token, privateShare.token);
      assert.equal((await fetch(base + privateUrl)).status, 200);
      assert.equal((await request(accessPath, "PATCH", { mode: "invited", emails: ["threads-b@example.test"] })).status, 200);
      assert.equal((await fetch(base + privateUrl)).status, 401);
      assert.equal((await request(privateUrl, "GET", undefined, b)).status, 200);
      assert.equal((await request(accessPath, "PATCH", { mode: "invited", emails: ["threads-c@example.test"], append: true })).status, 200);
      assert.equal((await request(accessPath, "PATCH", { mode: "link" })).status, 200);
      assert.equal((await request(accessPath, "PATCH", { mode: "invited" })).status, 200);
      assert.equal((await request(privateUrl, "GET", undefined, b)).status, 200);
      assert.equal((await request(privateUrl, "GET", undefined, c)).status, 200);
      assert.equal((await request(accessPath, "DELETE")).status, 204);
    });

    await t.test("GET /threads paginates by lastActivityAt", async () => {
      const start = Date.parse("2026-12-01T00:00:00.000Z");
      const threads = await ThreadModel.create(Array.from({ length: 25 }, (_, i) => ({
        userId: c.id, title: "Cuộc phân trang " + i, lastActivityAt: new Date(start - i * 60_000),
      })));
      const ids: string[] = [];
      const first = await data<{ items: ThreadItem[]; nextCursor: string | null }>(await request("/threads", "GET", undefined, c));
      assert.equal(first.items.length, 20);
      assert.ok(first.nextCursor);
      ids.push(...first.items.map((item) => item.id));
      const second = await data<{ items: ThreadItem[]; nextCursor: string | null }>(
        await request("/threads?cursor=" + first.nextCursor, "GET", undefined, c));
      assert.equal(second.items.length, 5);
      assert.equal(second.nextCursor, null);
      ids.push(...second.items.map((item) => item.id));
      assert.equal(new Set(ids).size, 25);
      assert.deepEqual(ids, threads.map((thread) => String(thread._id)));
      const pinnedPath = "/threads/pinned?ids=" + threads[24]._id + "," + firstThread;
      const pinned = await data<ThreadItem[]>(await request(pinnedPath, "GET", undefined, c));
      assert.deepEqual(pinned.map((item) => item.id), [String(threads[24]._id)]);
      assert.equal((await request("/threads/pinned?ids=bad", "GET", undefined, c)).status, 400);
      for (const query of ["limit=0", "limit=51", "cursor=bad", "userId=" + a.id])
        assert.equal((await request("/threads?" + query, "GET", undefined, c)).status, 400, query);
      const oldest = String(threads[24]._id);
      assert.equal((await generate({ prompt: "Đẩy cuộc cũ lên đầu", threadId: oldest }, c)).status, 202);
      const after = await data<{ items: ThreadItem[] }>(await request("/threads?limit=1", "GET", undefined, c));
      assert.equal(after.items[0].id, oldest);
      await drain();
    });

    await t.test("GET /threads/:id/generations returns newest first with imageDeleted", async () => {
      const second = await generate({ prompt: "Thêm nền sao băng", threadId: firstThread });
      assert.equal(second.status, 202);
      const secondJob = await data<JobItem>(second);
      assert.equal(secondJob.threadId, firstThread);
      assert.equal(secondJob.continuedFromImageId, firstJob.imageId);
      await drain();
      assert.equal((await request("/images/" + firstJob.imageId, "DELETE")).status, 204);
      const page = await data<{ items: JobItem[]; nextCursor: string | null }>(await request("/threads/" + firstThread + "/generations"));
      assert.deepEqual(page.items.map((item) => item.id), [secondJob.id, firstJob.id]);
      assert.equal(page.nextCursor, null);
      assert.equal(page.items[0].imageDeleted, false);
      assert.equal(page.items[0].status, "succeeded");
      assert.equal(page.items[0].continuedFromImageId, firstJob.imageId);
      assert.equal(page.items[1].imageDeleted, true);
      assert.ok(page.items.every((item) => item.threadId === firstThread));
      const one = await data<{ items: JobItem[]; nextCursor: string | null }>(await request("/threads/" + firstThread + "/generations?limit=1"));
      assert.deepEqual(one.items.map((item) => item.id), [secondJob.id]);
      assert.ok(one.nextCursor);
      const rest = await data<{ items: JobItem[]; nextCursor: string | null }>(
        await request("/threads/" + firstThread + "/generations?limit=1&cursor=" + one.nextCursor));
      assert.deepEqual(rest.items.map((item) => item.id), [firstJob.id]);
      assert.equal(rest.nextCursor, null);
      const thread = await data<ThreadItem>(await request("/threads/" + firstThread));
      assert.equal(thread.coverImageUrl, contentUrl((await data<JobItem>(await request("/generations/" + secondJob.id))).imageId!));
    });

    await t.test("rename and hide", async () => {
      const accepted = await data<JobItem>(await generate({ prompt: "Cuộc sẽ bị ẩn" }));
      await drain();
      const threadId = accepted.threadId!;
      for (const body of [{ title: " " }, { title: "x".repeat(121) }, { title: "Hợp lệ", userId: String(b.id) }, {}])
        assert.equal((await request("/threads/" + threadId, "PATCH", body)).status, 400);
      const renamed = await request("/threads/" + threadId, "PATCH", { title: "  Đã đổi tên  " });
      assert.equal(renamed.status, 200);
      assert.equal((await data<ThreadItem>(renamed)).title, "Đã đổi tên");
      assert.equal((await data<ThreadItem>(await request("/threads/" + threadId))).title, "Đã đổi tên");
      const before = await reserved(a);
      assert.equal((await request("/threads/" + threadId, "DELETE")).status, 204);
      assert.equal((await request("/threads/" + threadId)).status, 404);
      assert.equal((await request("/threads/" + threadId + "/generations")).status, 404);
      assert.equal((await request("/threads/" + threadId, "PATCH", { title: "Không được" })).status, 404);
      assert.equal((await request("/threads/" + threadId, "DELETE")).status, 404);
      const list = await data<{ items: ThreadItem[] }>(await request("/threads?limit=50"));
      assert.equal(list.items.some((item) => item.id === threadId), false);
      const history = await data<{ items: JobItem[] }>(await request("/generations?limit=50"));
      assert.equal(history.items.find((item) => item.id === accepted.id)!.threadId, null);
      assert.equal(history.items.find((item) => item.id === firstJob.id)!.threadId, firstThread);
      const polled = await request("/generations/" + accepted.id);
      assert.equal(polled.status, 200);
      assert.equal((await data<JobItem>(polled)).threadId, null);
      const blocked = await generate({ prompt: "Gửi vào cuộc đã ẩn", threadId });
      assert.equal(blocked.status, 404);
      assert.equal((await blocked.json()).error.code, "NOT_FOUND");
      assert.equal(await reserved(a), before);
    });

    await t.test("hide while job running releases locks", async () => {
      const accepted = await data<JobItem>(await generate({ prompt: "Đang chạy thì bị ẩn" }));
      const threadId = accepted.threadId!;
      assert.equal((await UserModel.findById(a.id))!.activeGenerationCount, 1);
      assert.equal((await request("/threads/" + threadId, "DELETE")).status, 204);
      const hidden = await ThreadModel.findById(threadId);
      assert.ok(hidden?.hiddenAt);
      assert.equal(String(hidden.activeGenerationId), accepted.id);
      await service.runOnce();
      assert.equal((await GenerationModel.findById(accepted.id))!.status, "succeeded");
      assert.equal((await UserModel.findById(a.id))!.activeGenerationCount, 0);
      assert.equal((await ThreadModel.findById(threadId))!.activeGenerationId, null);
    });

    await t.test("fork from succeeded image", async () => {
      const sourceJob = await data<JobItem>(await generate({ prompt: "Phố cổ Hội An về đêm" }));
      await drain();
      const sourceThread = sourceJob.threadId!;
      const source = await data<JobItem>(await request("/generations/" + sourceJob.id));
      const sourceTitle = (await data<ThreadItem>(await request("/threads/" + sourceThread))).title;
      const jobsBefore = await GenerationModel.countDocuments();
      const reservedBefore = await reserved(a);
      const readsBefore = reads;
      const callsBefore = generateCalls;
      const forked = await request("/threads/" + sourceThread + "/fork", "POST", { generationId: source.id });
      assert.equal(forked.status, 201);
      const fork = await data<ThreadItem>(forked);
      assert.notEqual(fork.id, sourceThread);
      assert.deepEqual(fork.forkedFrom, { threadId: sourceThread, title: sourceTitle });
      assert.equal(fork.title, forkTitle(sourceTitle));
      assert.equal(fork.seedImageId, source.imageId);
      assert.equal(fork.activeGenerationId, null);
      assert.equal(fork.coverImageUrl, contentUrl(source.imageId!));
      assert.equal(await GenerationModel.countDocuments(), jobsBefore);
      assert.equal(await reserved(a), reservedBefore);
      assert.equal(reads, readsBefore);
      assert.equal(generateCalls, callsBefore);
      const stored = await ThreadModel.findById(fork.id);
      assert.equal(String(stored!.forkedFrom!.generationId), source.id);
      assert.equal(String(stored!.forkedFrom!.imageId), source.imageId);
      assert.deepEqual((await data<{ items: JobItem[] }>(await request("/threads/" + fork.id + "/generations"))).items, []);
      assert.equal((await data<{ items: ThreadItem[] }>(await request("/threads?limit=1"))).items[0].id, fork.id);

      const failed = await GenerationModel.create({
        userId: a.id, threadId: new Types.ObjectId(sourceThread), requestKey: "threads-api-failed-job", requestFingerprint: "fixture",
        originalPrompt: "Failed fixture", submittedPrompt: "Failed fixture", provider: "test", model: "fixture-model", status: "failed",
        quotaReservation: { dateKey: "2026-12-10", userReserved: true, appReserved: true },
      });
      for (const generationId of [String(failed._id), firstJob.id, "abc", String(new Types.ObjectId())])
        assert.equal((await request("/threads/" + sourceThread + "/fork", "POST", { generationId })).status, 404, generationId);
      for (const body of [{}, { generationId: source.id, title: "x" }, { generationId: 5 }])
        assert.equal((await request("/threads/" + sourceThread + "/fork", "POST", body)).status, 400);

      // Hidden origin: the fork keeps its link id but no longer exposes the origin title.
      assert.equal((await request("/threads/" + sourceThread, "DELETE")).status, 204);
      assert.deepEqual((await data<ThreadItem>(await request("/threads/" + fork.id))).forkedFrom, { threadId: sourceThread });
      assert.equal((await request("/threads/" + sourceThread + "/fork", "POST", { generationId: source.id })).status, 404);

      // First prompt in the fork continues from the seed image.
      const continued = await generate({ prompt: "Thêm đèn lồng", threadId: fork.id });
      assert.equal(continued.status, 202);
      assert.equal((await data<JobItem>(continued)).continuedFromImageId, source.imageId);
      await drain();

      // A deleted image cannot seed a fork.
      const other = await data<JobItem>(await generate({ prompt: "Ảnh sẽ bị xóa" }));
      await drain();
      const otherJob = await data<JobItem>(await request("/generations/" + other.id));
      assert.equal((await request("/images/" + otherJob.imageId, "DELETE")).status, 204);
      assert.equal((await request("/threads/" + other.threadId + "/fork", "POST", { generationId: other.id })).status, 404);
    });

    await t.test("ownership", async () => {
      const paths: [string, string, unknown][] = [
        ["/threads/" + firstThread, "GET", undefined],
        ["/threads/" + firstThread + "/generations", "GET", undefined],
        ["/threads/" + firstThread, "PATCH", { title: "Chiếm quyền" }],
        ["/threads/" + firstThread, "DELETE", undefined],
        ["/threads/" + firstThread + "/fork", "POST", { generationId: firstJob.id }],
      ];
      const threadsBefore = await ThreadModel.countDocuments();
      for (const [path, method, body] of paths) {
        assert.equal((await fetch(base + path, { method, headers: { Origin: origin } })).status, 401, path);
        const foreign = await request(path, method, body, b);
        assert.equal(foreign.status, 404, method + " " + path);
        const missing = await request(path.replace(firstThread, String(new Types.ObjectId())), method, body, b);
        assert.deepEqual(await foreign.json(), await missing.json());
        assert.equal((await request(path.replace(firstThread, "abc"), method, body, b)).status, 404);
      }
      assert.equal(await ThreadModel.countDocuments(), threadsBefore);
      const stored = await ThreadModel.findById(firstThread);
      assert.equal(stored!.hiddenAt, null);
      assert.notEqual(stored!.title, "Chiếm quyền");
      assert.deepEqual((await data<{ items: ThreadItem[] }>(await request("/threads", "GET", undefined, b))).items, []);
      const before = await reserved(b);
      const jobsBefore = await GenerationModel.countDocuments({ userId: b.id });
      for (const threadId of [firstThread, "abc", 42]) {
        const response = await generate({ prompt: "Không phải cuộc của tôi", threadId }, b);
        assert.equal(response.status, typeof threadId === "number" ? 400 : 404, String(threadId));
      }
      assert.equal(await reserved(b), before);
      assert.equal(await GenerationModel.countDocuments({ userId: b.id }), jobsBefore);
      assert.equal(await ThreadModel.countDocuments({ userId: b.id }), 0);
    });

    await t.test("CSRF required on PATCH/DELETE/fork", async () => {
      for (const [path, method, body] of [
        ["/threads/" + firstThread, "PATCH", { title: "Không có CSRF" }],
        ["/threads/" + firstThread, "DELETE", undefined],
        ["/threads/" + firstThread + "/fork", "POST", { generationId: firstJob.id }],
      ] as const) {
        assert.equal((await request(path, method, body, a, null)).status, 403, method + " " + path);
        assert.equal((await request(path, method, body, a, "wrong")).status, 403, method + " " + path);
      }
      const stored = await ThreadModel.findById(firstThread);
      assert.equal(stored!.hiddenAt, null);
      assert.notEqual(stored!.title, "Không có CSRF");
    });
  } finally {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    await mongoose.disconnect();
    await repl.stop();
    await rm(temp, { recursive: true, force: true });
  }
});
