import assert from "node:assert/strict";
import { test } from "node:test";
import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import mongoose, { Types } from "mongoose";
import sharp from "sharp";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import {
  createDeclaredIndexes,
  DailyUsageModel,
  GenerationModel,
  ImageModel,
  ThreadModel,
  UserModel,
} from "../../src/models/index.js";
import { GenerationService } from "../../src/modules/generations/service.js";
import { reconcileGenerationLocks } from "../../src/modules/generations/locks.js";
import { forkTitle, threadTitleFromPrompt } from "../../src/modules/threads/title.js";
import { AppError } from "../../src/errors/app-error.js";
import type { ImageProvider } from "../../src/providers/cloudflare.js";
import type { ImageStorage } from "../../src/storage/storage.js";

const isCode = (code: string, status?: number) => (error: unknown) =>
  error instanceof AppError && error.code === code && (status === undefined || error.statusCode === status);

test("thread locks, active generation cap and new-thread accept", { timeout: 180000 }, async (t) => {
  const repl = await MongoMemoryReplSet.create({ binary: { version: "8.2.6" }, replSet: { count: 1 } });
  const temp = await mkdtemp(join(tmpdir(), "flux-threads-accept-"));
  try {
    await mongoose.connect(repl.getUri("flux_threads_accept_test"));
    await createDeclaredIndexes();
    const png = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#224466" } }).png().toBuffer();
    const objects = new Map<string, Buffer>();
    const storage: ImageStorage = {
      async put(key, bytes) {
        objects.set(key, Buffer.from(bytes));
        return { provider: "test", accountAlias: "isolated", key, deliveryMode: "private" };
      },
      async openRead(object) { return Readable.from(objects.get(object.key)!); },
      async delete(object) { objects.delete(object.key); },
    };
    const neverCalled: ImageProvider = { async generate() { throw new Error("Provider must not be called in accept tests"); } };
    const make = (cooldownMs = 0, provider: ImageProvider = neverCalled, userLimit = 10) =>
      new GenerationService(provider, storage, { userLimit, appLimit: 100, cooldownMs, checkpointDir: join(temp, "checkpoints") });
    let userNumber = 0;
    const newUser = () => UserModel.create({
      displayName: "Thread accept fixture", email: `thread-accept-${userNumber++}@example.test`, passwordHash: "unused-fixture-hash",
    });
    const reserved = async (userId: Types.ObjectId) =>
      (await DailyUsageModel.findOne({ scopeType: "user", scopeId: String(userId) }))?.reservedRequests ?? 0;
    async function reset() {
      await Promise.all([UserModel, ThreadModel, GenerationModel, DailyUsageModel, ImageModel].map((model) => model.deleteMany({})));
    }

    await t.test("accept without threadId creates one thread and replay reuses it", async () => {
      await reset();
      const user = await newUser();
      const service = make();
      const prompt = "  Một   con mèo\n trên mái nhà lúc hoàng hôn  ";
      const first = await service.accept(user._id, "thread-new-request-key-1", prompt);
      const second = await service.accept(user._id, "thread-new-request-key-1", prompt);
      assert.ok(first && second);
      assert.equal(String(first._id), String(second._id));
      assert.equal(await ThreadModel.countDocuments(), 1);
      assert.equal(await reserved(user._id), 1);
      const thread = await ThreadModel.findOne();
      assert.ok(thread);
      assert.equal(String(first.threadId), String(thread._id));
      assert.equal(String(thread.userId), String(user._id));
      assert.equal(thread.title, threadTitleFromPrompt(prompt));
      assert.equal(String(thread.activeGenerationId), String(first._id));
      assert.equal((await UserModel.findById(user._id))!.activeGenerationCount, 1);
      assert.equal((await UserModel.findById(user._id))!.activeGenerationId, null);
    });

    await t.test("same thread second job is THREAD_BUSY", async () => {
      await reset();
      const user = await newUser();
      const service = make();
      const thread = await ThreadModel.create({ userId: user._id, title: "Busy thread", lastActivityAt: new Date() });
      const outcomes = await Promise.allSettled([0, 1].map((index) =>
        service.accept(user._id, `thread-busy-request-key-${index}`, "Synthetic busy thread", undefined, undefined, undefined, thread._id)));
      assert.equal(outcomes.filter((outcome) => outcome.status === "fulfilled").length, 1);
      const rejected = outcomes.find((outcome) => outcome.status === "rejected");
      assert.ok(rejected?.status === "rejected");
      assert.equal(rejected.reason.code, "THREAD_BUSY");
      assert.equal(await reserved(user._id), 1);
      assert.equal(await GenerationModel.countDocuments({ userId: user._id }), 1);
      assert.equal((await UserModel.findById(user._id))!.activeGenerationCount, 1);
    });

    await t.test("three threads accepted, fourth TOO_MANY_ACTIVE_GENERATIONS", async () => {
      await reset();
      const user = await newUser();
      const service = make();
      for (let index = 0; index < 3; index++)
        assert.ok(await service.accept(user._id, `thread-cap-request-key-${index}`, `Synthetic cap ${index}`));
      await assert.rejects(service.accept(user._id, "thread-cap-request-key-3", "Synthetic cap 3"), isCode("TOO_MANY_ACTIVE_GENERATIONS", 409));
      assert.equal(await ThreadModel.countDocuments({ userId: user._id }), 3);
      assert.equal(await GenerationModel.countDocuments({ userId: user._id }), 3);
      assert.equal(await reserved(user._id), 3);
      assert.equal((await UserModel.findById(user._id))!.activeGenerationCount, 3);
    });

    await t.test("cooldown 3000ms returns GENERATION_IN_PROGRESS", async () => {
      await reset();
      const user = await newUser();
      const service = make(3000);
      assert.ok(await service.accept(user._id, "thread-cooldown-request-key-1", "Synthetic cooldown one"));
      await assert.rejects(service.accept(user._id, "thread-cooldown-request-key-2", "Synthetic cooldown two"), isCode("GENERATION_IN_PROGRESS", 409));
      assert.equal(await ThreadModel.countDocuments({ userId: user._id }), 1);
      assert.equal(await reserved(user._id), 1);
      assert.equal((await UserModel.findById(user._id))!.activeGenerationCount, 1);
    });

    await t.test("foreign or hidden thread is NOT_FOUND without quota", async () => {
      await reset();
      const owner = await newUser();
      const intruder = await newUser();
      const service = make();
      const foreign = await ThreadModel.create({ userId: owner._id, title: "Owner thread", lastActivityAt: new Date() });
      const hidden = await ThreadModel.create({ userId: intruder._id, title: "Hidden thread", lastActivityAt: new Date(), hiddenAt: new Date() });
      await assert.rejects(service.accept(intruder._id, "thread-foreign-request-key", "Synthetic foreign", undefined, undefined, undefined, foreign._id), isCode("NOT_FOUND", 404));
      await assert.rejects(service.accept(intruder._id, "thread-hidden-request-key", "Synthetic hidden", undefined, undefined, undefined, hidden._id), isCode("NOT_FOUND", 404));
      await assert.rejects(service.accept(intruder._id, "thread-missing-request-key", "Synthetic missing", undefined, undefined, undefined, new Types.ObjectId()), isCode("NOT_FOUND", 404));
      assert.equal(await reserved(intruder._id), 0);
      assert.equal(await GenerationModel.countDocuments(), 0);
      assert.equal((await ThreadModel.findById(foreign._id))!.activeGenerationId, null);
      assert.equal((await ThreadModel.findById(hidden._id))!.activeGenerationId, null);
      assert.equal((await UserModel.findById(intruder._id))!.activeGenerationCount, 0);
    });

    await t.test("threadId is part of the fingerprint only when passed", async () => {
      await reset();
      const user = await newUser();
      const service = make();
      const job = await service.accept(user._id, "thread-fingerprint-key-1", "Synthetic fingerprint");
      assert.ok(job);
      // Legacy replay (no threadId) still returns the job even though it now belongs to a thread.
      assert.equal(String((await service.accept(user._id, "thread-fingerprint-key-1", "Synthetic fingerprint"))!._id), String(job._id));
      // Same key in an explicit other thread is a conflict.
      const other = await ThreadModel.create({ userId: user._id, title: "Other", lastActivityAt: new Date() });
      await assert.rejects(service.accept(user._id, "thread-fingerprint-key-1", "Synthetic fingerprint", undefined, undefined, undefined, other._id), isCode("IDEMPOTENCY_CONFLICT", 409));
      const explicit = await service.accept(user._id, "thread-fingerprint-key-2", "Synthetic fingerprint", undefined, undefined, undefined, other._id);
      assert.ok(explicit);
      assert.equal(String(explicit.threadId), String(other._id));
      assert.equal(String((await service.accept(user._id, "thread-fingerprint-key-2", "Synthetic fingerprint", undefined, undefined, undefined, other._id))!._id), String(explicit._id));
      assert.equal(await reserved(user._id), 2);
    });

    await t.test("terminal states release thread and counter exactly once", async () => {
      await reset();
      const user = await newUser();
      let fail = true, calls = 0;
      const service = make(0, { async generate() {
        calls++;
        if (fail) throw new AppError(502, "PROVIDER_REJECTED", "Synthetic provider rejection.");
        return png;
      } });
      const failedJob = await service.accept(user._id, "thread-terminal-request-key-1", "Synthetic terminal failure");
      assert.ok(failedJob?.threadId);
      await service.runOnce();
      assert.equal((await GenerationModel.findById(failedJob._id))!.status, "failed");
      assert.equal((await ThreadModel.findById(failedJob.threadId))!.activeGenerationId, null);
      assert.equal((await UserModel.findById(user._id))!.activeGenerationCount, 0);
      await service.runOnce();
      assert.equal((await UserModel.findById(user._id))!.activeGenerationCount, 0);

      fail = false;
      const succeededJob = await service.accept(user._id, "thread-terminal-request-key-2", "Synthetic terminal success", undefined, undefined, undefined, failedJob.threadId);
      assert.ok(succeededJob);
      assert.equal(String(succeededJob.threadId), String(failedJob.threadId));
      assert.equal((await UserModel.findById(user._id))!.activeGenerationCount, 1);
      await service.runOnce();
      assert.equal((await GenerationModel.findById(succeededJob._id))!.status, "succeeded");
      assert.equal((await ThreadModel.findById(failedJob.threadId))!.activeGenerationId, null);
      assert.equal((await UserModel.findById(user._id))!.activeGenerationCount, 0);
      await service.runOnce();
      await service.runOnce();
      assert.equal((await UserModel.findById(user._id))!.activeGenerationCount, 0);
      assert.equal(calls, 2);
    });

    await t.test("reconcile repairs legacy and stale locks", async () => {
      await reset();
      const legacyJobId = new Types.ObjectId();
      const doneJobId = new Types.ObjectId();
      const user = await UserModel.create({
        displayName: "Legacy lock fixture", email: "legacy-lock@example.test", passwordHash: "unused-fixture-hash",
        activeGenerationId: legacyJobId, activeGenerationCount: 0,
      });
      const staleCounter = await UserModel.create({
        displayName: "Stale counter fixture", email: "stale-counter@example.test", passwordHash: "unused-fixture-hash",
        activeGenerationCount: 2,
      });
      const thread = await ThreadModel.create({ userId: user._id, title: "Stale lock", lastActivityAt: new Date(), activeGenerationId: doneJobId });
      const base = {
        userId: user._id, requestFingerprint: "a".repeat(64), originalPrompt: "Synthetic legacy", submittedPrompt: "Synthetic legacy",
        provider: "cloudflare", model: "@cf/black-forest-labs/flux-1-schnell", settings: { steps: 4 },
        quotaReservation: { dateKey: new Date().toISOString().slice(0, 10), userReserved: true, appReserved: true, releasedAt: null },
      };
      await GenerationModel.create([
        { ...base, _id: legacyJobId, requestKey: "legacy-processing-key", status: "processing" },
        { ...base, _id: doneJobId, requestKey: "done-succeeded-key", status: "succeeded", threadId: thread._id },
      ]);
      await reconcileGenerationLocks();
      const repaired = await UserModel.findById(user._id);
      assert.equal(repaired!.activeGenerationCount, 1);
      assert.equal(repaired!.activeGenerationId, null);
      assert.equal((await ThreadModel.findById(thread._id))!.activeGenerationId, null);
      assert.equal((await UserModel.findById(staleCounter._id))!.activeGenerationCount, 0);

      // A threaded unfinished job whose thread lost its lock is re-locked and counted.
      const lostThread = await ThreadModel.create({ userId: user._id, title: "Lost lock", lastActivityAt: new Date() });
      const queuedId = new Types.ObjectId();
      await GenerationModel.create({ ...base, _id: queuedId, requestKey: "queued-lost-key", status: "queued", threadId: lostThread._id });
      await reconcileGenerationLocks();
      assert.equal(String((await ThreadModel.findById(lostThread._id))!.activeGenerationId), String(queuedId));
      assert.equal((await UserModel.findById(user._id))!.activeGenerationCount, 2);
    });

    await t.test("reconcile keeps the lock of a job accepted after its snapshot", async () => {
      await reset();
      const user = await newUser();
      const service = make();
      let lateJob: Awaited<ReturnType<typeof service.accept>> = null;
      // Inject an accept right after reconcile's unfinished-job snapshot resolves (as a concurrent
      // HTTP request would), by wrapping only the first GenerationModel.find call.
      const originalFind = GenerationModel.find;
      let injected = false;
      GenerationModel.find = function (this: typeof GenerationModel, ...args: Parameters<typeof originalFind>) {
        const query = originalFind.apply(this, args);
        if (injected) return query;
        injected = true;
        const exec = query.exec.bind(query);
        query.exec = (async (...execArgs: Parameters<typeof exec>) => {
          const result = await exec(...execArgs);
          lateJob = await service.accept(user._id, "late-accept-request-key", "Synthetic late accept");
          return result;
        }) as typeof query.exec;
        return query;
      } as typeof originalFind;
      try {
        await reconcileGenerationLocks();
      } finally {
        GenerationModel.find = originalFind;
      }
      assert.ok(injected);
      const job = lateJob as Awaited<ReturnType<typeof service.accept>>;
      assert.ok(job?.threadId);
      assert.equal(String((await ThreadModel.findById(job.threadId))!.activeGenerationId), String(job._id));
      assert.equal((await UserModel.findById(user._id))!.activeGenerationCount, 1);
      await assert.rejects(
        service.accept(user._id, "late-second-request-key", "Synthetic second", undefined, undefined, undefined, job.threadId),
        isCode("THREAD_BUSY", 409),
      );
      // Finishing the job releases the lock and the counter exactly once.
      const finisher = make(0, { async generate() { throw new AppError(502, "PROVIDER_REJECTED", "Synthetic provider rejection."); } });
      await finisher.runOnce();
      assert.equal((await GenerationModel.findById(job._id))!.status, "failed");
      assert.equal((await ThreadModel.findById(job.threadId))!.activeGenerationId, null);
      assert.equal((await UserModel.findById(user._id))!.activeGenerationCount, 0);
    });

    async function legacyJob(userId: Types.ObjectId, requestKey: string) {
      const [job] = await GenerationModel.create([{
        userId, requestKey, requestFingerprint: "b".repeat(64), originalPrompt: "Synthetic legacy job", submittedPrompt: "Synthetic legacy job",
        provider: "cloudflare", model: "@cf/black-forest-labs/flux-1-schnell", settings: { steps: 4 }, status: "queued",
        quotaReservation: { dateKey: new Date().toISOString().slice(0, 10), userReserved: true, appReserved: true, releasedAt: null },
      }]);
      assert.equal(job.threadId, null);
      return job;
    }

    await t.test("legacy job release with the old flag still set clears it without decrementing", async () => {
      await reset();
      // Counter 1 belongs to some other counted job; the flagged legacy job was never counted.
      const user = await UserModel.create({
        displayName: "Legacy flag fixture", email: "legacy-flag@example.test", passwordHash: "unused-fixture-hash",
        activeGenerationCount: 1,
      });
      const job = await legacyJob(user._id, "legacy-flag-request-key");
      await UserModel.updateOne({ _id: user._id }, { $set: { activeGenerationId: job._id } });
      const service = make(0, { async generate() { throw new AppError(502, "PROVIDER_REJECTED", "Synthetic provider rejection."); } });
      await service.runOnce();
      assert.equal((await GenerationModel.findById(job._id))!.status, "failed");
      const after = await UserModel.findById(user._id);
      assert.equal(after!.activeGenerationId, null);
      assert.equal(after!.activeGenerationCount, 1);
      await service.runOnce();
      assert.equal((await UserModel.findById(user._id))!.activeGenerationCount, 1);
    });

    await t.test("legacy job release after reconcile decrements the counter once", async () => {
      await reset();
      const user = await UserModel.create({
        displayName: "Legacy reconciled fixture", email: "legacy-reconciled@example.test", passwordHash: "unused-fixture-hash",
      });
      const job = await legacyJob(user._id, "legacy-reconciled-request-key");
      await UserModel.updateOne({ _id: user._id }, { $set: { activeGenerationId: job._id, activeGenerationCount: 0 } });
      await reconcileGenerationLocks();
      const reconciled = await UserModel.findById(user._id);
      assert.equal(reconciled!.activeGenerationId, null);
      assert.equal(reconciled!.activeGenerationCount, 1);
      const service = make(0, { async generate() { return png; } });
      await service.runOnce();
      assert.equal((await GenerationModel.findById(job._id))!.status, "succeeded");
      const after = await UserModel.findById(user._id);
      assert.equal(after!.activeGenerationId, null);
      assert.equal(after!.activeGenerationCount, 0);
      await service.runOnce();
      assert.equal((await UserModel.findById(user._id))!.activeGenerationCount, 0);
    });

    await t.test("cleanup keeps input files of an accept that has not committed yet", async () => {
      await reset();
      const service = make();
      const dir = join(temp, "checkpoints");
      await mkdir(dir, { recursive: true });
      // A fresh id with no job yet: the accept wrote its input file but the transaction is still open.
      const fresh = new Types.ObjectId();
      const freshFiles = [`${fresh}.input.png`, `${fresh}.input.1.png`];
      // An id older than the grace window with no job: a real orphan.
      const old = Types.ObjectId.createFromTime(Math.floor(Date.now() / 1000) - 3600);
      const oldFile = `${old}.input.png`;
      for (const file of [...freshFiles, oldFile]) await writeFile(join(dir, file), png);
      await service.cleanup();
      for (const file of freshFiles) await access(join(dir, file));
      await assert.rejects(access(join(dir, oldFile)), { code: "ENOENT" });
    });

    await t.test("THREAD_BUSY pre-check returns the replay when the same key just committed", async () => {
      await reset();
      const user = await newUser();
      const service = make();
      const thread = await ThreadModel.create({ userId: user._id, title: "Replay race thread", lastActivityAt: new Date() });
      const key = "thread-replay-race-request-key";
      const job = await service.accept(user._id, key, "Synthetic replay race", undefined, undefined, undefined, thread._id);
      assert.ok(job);
      assert.equal(String((await ThreadModel.findById(thread._id))!.activeGenerationId), String(job._id));
      // Simulate the resend reading before the first copy committed: the first replay lookup misses.
      const originalFindOne = GenerationModel.findOne;
      let missed = false;
      GenerationModel.findOne = function (this: typeof GenerationModel, ...args: Parameters<typeof originalFindOne>) {
        if (!missed && (args[0] as { requestKey?: string } | undefined)?.requestKey === key) {
          missed = true;
          return Promise.resolve(null) as unknown as ReturnType<typeof originalFindOne>;
        }
        return originalFindOne.apply(this, args);
      } as typeof originalFindOne;
      try {
        const replay = await service.accept(user._id, key, "Synthetic replay race", undefined, undefined, undefined, thread._id);
        assert.ok(missed);
        assert.equal(String(replay!._id), String(job._id));
      } finally {
        GenerationModel.findOne = originalFindOne;
      }
      await assert.rejects(
        service.accept(user._id, key, "Synthetic different prompt", undefined, undefined, undefined, thread._id),
        isCode("IDEMPOTENCY_CONFLICT", 409),
      );
      assert.equal(await GenerationModel.countDocuments({ userId: user._id }), 1);
      assert.equal(await reserved(user._id), 1);
    });

    await t.test("thread title keeps surrogate pairs", () => {
      const title = threadTitleFromPrompt("a".repeat(59) + "😀b");
      assert.ok(title.endsWith("😀…"));
      assert.doesNotMatch(title, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
      assert.equal(threadTitleFromPrompt("   \n\t "), "Cuộc tạo ảnh");
      assert.equal(threadTitleFromPrompt("Ngắn"), "Ngắn");
      assert.ok(threadTitleFromPrompt("😀".repeat(80)).length <= 120);
      const fork = forkTitle("x".repeat(120));
      assert.ok(fork.length <= 120);
      assert.ok(fork.endsWith(" (nhánh)"));
      const emojiFork = forkTitle("😀".repeat(60));
      assert.ok(emojiFork.length <= 120);
      assert.doesNotMatch(emojiFork, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
      assert.equal(forkTitle("Mèo"), "Mèo (nhánh)");
    });
  } finally {
    await mongoose.disconnect();
    await repl.stop();
    await rm(temp, { recursive: true, force: true });
  }
});
