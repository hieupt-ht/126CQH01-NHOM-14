import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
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
import { normalizeReferenceImage } from "../../src/modules/generations/reference-image.js";
import { AppError } from "../../src/errors/app-error.js";
import { digest, type ImageStorage } from "../../src/storage/storage.js";
import type { ImageProvider } from "../../src/providers/cloudflare.js";
import { CloudflarePromptTranslator } from "../../src/providers/prompt-translation.js";

const TEXT_MODEL = "@cf/black-forest-labs/flux-1-schnell";
const REFERENCE_MODEL = "@cf/black-forest-labs/flux-2-klein-4b";
const isCode = (code: string, status?: number) => (error: unknown) =>
  error instanceof AppError && error.code === code && (status === undefined || error.statusCode === status);

test("thread continuation image", { timeout: 180000 }, async (t) => {
  const repl = await MongoMemoryReplSet.create({ binary: { version: "8.2.6" }, replSet: { count: 1 } });
  const temp = await mkdtemp(join(tmpdir(), "flux-threads-continuation-"));
  try {
    await mongoose.connect(repl.getUri("flux_threads_continuation_test"));
    await createDeclaredIndexes();
    const png = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#224466" } }).png().toBuffer();
    const objects = new Map<string, Buffer>();
    const state = {
      openReads: 0, failRead: false, failProvider: false, providerImageCounts: [] as number[], providerPrompts: [] as string[],
      providerReferenceDigests: [] as string[][],
      nextOutput: null as Buffer | null,
      onRead: null as null | (() => Promise<void>),
    };
    const storage: ImageStorage = {
      async put(key, bytes) {
        objects.set(key, Buffer.from(bytes));
        return { provider: "test", accountAlias: "isolated", key, deliveryMode: "private" };
      },
      async openRead(object) {
        state.openReads++;
        if (state.failRead) throw new Error("Synthetic storage read failure");
        const hook = state.onRead;
        state.onRead = null;
        if (hook) await hook();
        const bytes = objects.get(object.key);
        if (!bytes) throw new Error("Synthetic missing object");
        return Readable.from([bytes]);
      },
      async delete(object) { objects.delete(object.key); },
    };
    const provider: ImageProvider = {
      async generate(prompt, referenceImages) {
        state.providerImageCounts.push(referenceImages?.length ?? 0);
        state.providerPrompts.push(prompt);
        state.providerReferenceDigests.push((referenceImages ?? []).map(digest));
        if (state.failProvider) throw new AppError(502, "PROVIDER_REJECTED", "Synthetic provider rejection.");
        const output = state.nextOutput ?? png;
        state.nextOutput = null;
        return output;
      },
    };
    const service = new GenerationService(provider, storage, { userLimit: 20, appLimit: 100, cooldownMs: 0, checkpointDir: join(temp, "checkpoints") });
    let userNumber = 0, keyNumber = 0;
    const newUser = () => UserModel.create({
      displayName: "Thread continuation fixture", email: `thread-continuation-${userNumber++}@example.test`, passwordHash: "unused-fixture-hash",
    });
    const nextKey = () => `continuation-request-key-${keyNumber++}`;
    const reserved = async (userId: Types.ObjectId) =>
      (await DailyUsageModel.findOne({ scopeType: "user", scopeId: String(userId) }))?.reservedRequests ?? 0;
    const attachments = (count: number) => Promise.all(Array.from({ length: count }, async (_, index) => {
      const bytes = await sharp({ create: { width: 32 + index, height: 32, channels: 3, background: "#336699" } }).png().toBuffer();
      return normalizeReferenceImage(bytes, "image/png", digest(bytes));
    }));
    async function reset() {
      await Promise.all([UserModel, ThreadModel, GenerationModel, DailyUsageModel, ImageModel].map((model) => model.deleteMany({})));
      Object.assign(state, { openReads: 0, failRead: false, failProvider: false, providerImageCounts: [], providerPrompts: [], providerReferenceDigests: [], nextOutput: null, onRead: null });
    }
    async function finish(job: { _id: Types.ObjectId } | null) {
      assert.ok(job);
      await service.runOnce();
      return (await GenerationModel.findById(job._id))!;
    }
    async function syntheticImage(userId: Types.ObjectId) {
      const key = "synthetic/" + String(new Types.ObjectId()) + ".png";
      objects.set(key, png);
      return ImageModel.create({
        userId, generationId: new Types.ObjectId(), title: "Synthetic seed",
        storage: { provider: "test", accountAlias: "isolated", key, deliveryMode: "private" },
        integrity: { sha256: digest(png) }, width: 64, height: 64, format: "png", bytes: png.length,
      });
    }

    await t.test("first job in new thread is text-only", async () => {
      await reset();
      const user = await newUser();
      const job = await service.accept(user._id, nextKey(), "Synthetic first");
      assert.ok(job);
      assert.equal(job.model, TEXT_MODEL);
      assert.equal(job.continuedFromImageId, null);
      assert.equal(state.openReads, 0);
    });

    await t.test("next job continues from latest succeeded image", async () => {
      await reset();
      const user = await newUser();
      const first = await finish(await service.accept(user._id, nextKey(), "Synthetic first"));
      assert.equal(first.status, "succeeded");
      const second = await service.accept(user._id, nextKey(), "Synthetic second", undefined, undefined, undefined, first.threadId);
      assert.ok(second);
      assert.equal(String(second.continuedFromImageId), String(first.imageId));
      assert.equal(second.model, REFERENCE_MODEL);
      assert.ok(second.referenceImage);
      assert.equal((await finish(second)).status, "succeeded");
      assert.deepEqual(state.providerImageCounts, [0, 1]);
    });

    await t.test("Santa in New thread never inherits the same user's old turtle image; continuing its thread does", async () => {
      await reset();
      const user = await newUser();
      const original = "tạo cho tôi ảnh ông già noel đang cưỡi bầy tuần lộc bay giữa trời rồi phát quà rơi xuống";
      const expected = "Santa Claus riding a herd of reindeer flying in the open sky then dropping gifts downward";
      const translator = new CloudflarePromptTranslator("test", "test", async (_url, options) => {
        const terms = JSON.parse(String(options?.body)).messages[1].content.match(/FLUXTERM[A-F0-9]{8}X\d+END/g) ?? [];
        assert.equal(terms.length, 4);
        return new Response(JSON.stringify({ result: {
          response: `${terms[0]} ${terms[1]} ${terms[2]} then ${terms[3]}`,
        } }));
      });
      const guardedService = new GenerationService(provider, storage,
        { userLimit: 20, appLimit: 100, cooldownMs: 0, checkpointDir: join(temp, "checkpoints") },
        undefined, true, translator, true);
      const oldTurtle = await finish(await guardedService.accept(user._id, nextKey(), "A turtle indoors."));
      assert.equal(oldTurtle.status, "succeeded");
      for (const style of ["none", "spring"] as const) {
        const readsBefore = state.openReads;
        const fresh = await guardedService.accept(user._id, nextKey(), original,
          { style, aspectRatio: "auto" }, undefined, undefined, null);
        assert.ok(fresh);
        assert.notEqual(String(fresh.threadId), String(oldTurtle.threadId));
        assert.equal(fresh.continuedFromImageId, null);
        assert.equal(fresh.referenceImage, null);
        assert.equal(fresh.referenceImages?.length ?? 0, 0);
        assert.equal(fresh.model, TEXT_MODEL);
        assert.equal(state.openReads, readsBefore);
        assert.ok(fresh.submittedPrompt.startsWith(expected));
        assert.doesNotMatch(fresh.submittedPrompt, /turtle|tortoise|sleigh|FLUXTERM/i);
        assert.equal((await finish(fresh)).status, "succeeded");
        assert.equal(state.providerPrompts.at(-1), fresh.submittedPrompt);
        assert.equal(state.providerImageCounts.at(-1), 0);
      }
      const continued = await guardedService.accept(user._id, nextKey(), original,
        { style: "spring", aspectRatio: "auto" }, undefined, undefined, oldTurtle.threadId);
      assert.ok(continued);
      assert.equal(String(continued.continuedFromImageId), String(oldTurtle.imageId));
      assert.equal(continued.model, REFERENCE_MODEL);
      assert.ok(continued.referenceImage);
      assert.equal((await finish(continued)).status, "succeeded");
      assert.equal(state.providerImageCounts.at(-1), 1);
      assert.deepEqual(state.providerImageCounts, [0, 0, 0, 1]);
    });

    await t.test("reported berry request in New is text-only; same-thread edit receives exactly its previous image", async () => {
      await reset();
      const user = await newUser();
      const original = "tạo cho tôi bức ảnh trái dâu";
      const translator = new CloudflarePromptTranslator("test", "test", async (_url, options) => {
        const masked = JSON.parse(String(options?.body)).messages[1].content;
        const terms = masked.match(/FLUXTERM[A-F0-9]{8}X\d+END/g) ?? [];
        assert.equal(terms.length, 1);
        return new Response(JSON.stringify({ result: { response: `Create a photo of ${terms[0]}` } }));
      });
      const guardedService = new GenerationService(provider, storage,
        { userLimit: 20, appLimit: 100, cooldownMs: 0, checkpointDir: join(temp, "checkpoints") },
        undefined, true, translator, true);
      // Synthetic image fixture: no live baby image or local user's data is used.
      const priorBytes = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#aa3344" } }).png().toBuffer();
      state.nextOutput = priorBytes;
      const prior = await finish(await guardedService.accept(user._id, nextKey(), "A baby with many red berries."));
      const readsBefore = state.openReads;
      const fresh = await guardedService.accept(user._id, nextKey(), original,
        { style: "summer", aspectRatio: "auto" }, undefined, undefined, null);
      assert.ok(fresh);
      assert.notEqual(String(fresh.threadId), String(prior.threadId));
      assert.equal(fresh.model, TEXT_MODEL);
      assert.equal(fresh.continuedFromImageId, null);
      assert.equal(fresh.referenceImage, null);
      assert.equal(fresh.referenceImages?.length ?? 0, 0);
      assert.equal(state.openReads, readsBefore);
      assert.ok(fresh.submittedPrompt.startsWith("Create a photo of strawberry\n\nSummer atmosphere:"));
      assert.doesNotMatch(fresh.submittedPrompt, /baby|child|picking|harvest/i);
      await finish(fresh);
      assert.deepEqual(state.providerReferenceDigests.at(-1), []);

      const continued = await guardedService.accept(user._id, nextKey(), original,
        { style: "summer", aspectRatio: "auto" }, undefined, undefined, prior.threadId);
      assert.ok(continued);
      assert.equal(continued.model, REFERENCE_MODEL);
      assert.equal(String(continued.continuedFromImageId), String(prior.imageId));
      assert.equal(continued.submittedPrompt, fresh.submittedPrompt);
      await finish(continued);
      const normalizedPrior = await normalizeReferenceImage(priorBytes, "image/png", digest(priorBytes));
      assert.deepEqual(state.providerReferenceDigests.at(-1), [digest(normalizedPrior.bytes)]);
      assert.deepEqual(state.providerImageCounts, [0, 0, 1]);
    });

    await t.test("skips failed jobs and deleted images", async () => {
      await reset();
      const user = await newUser();
      const job1 = await finish(await service.accept(user._id, nextKey(), "Synthetic one"));
      const threadId = job1.threadId;
      state.failProvider = true;
      const job2 = await finish(await service.accept(user._id, nextKey(), "Synthetic two", undefined, undefined, undefined, threadId));
      assert.equal(job2.status, "failed");
      state.failProvider = false;
      const job3 = await finish(await service.accept(user._id, nextKey(), "Synthetic three", undefined, undefined, undefined, threadId));
      assert.equal(job3.status, "succeeded");
      await ImageModel.updateOne({ _id: job3.imageId }, { $set: { deletedAt: new Date(), storageDeletionStatus: "pending" } });
      const job4 = await service.accept(user._id, nextKey(), "Synthetic four", undefined, undefined, undefined, threadId);
      assert.ok(job4);
      assert.equal(String(job4.continuedFromImageId), String(job1.imageId));
    });

    await t.test("all images deleted falls back to text", async () => {
      await reset();
      const user = await newUser();
      const job1 = await finish(await service.accept(user._id, nextKey(), "Synthetic one"));
      await ImageModel.updateOne({ _id: job1.imageId }, { $set: { deletedAt: new Date(), storageDeletionStatus: "pending" } });
      const job2 = await service.accept(user._id, nextKey(), "Synthetic two", undefined, undefined, undefined, job1.threadId);
      assert.ok(job2);
      assert.equal(job2.continuedFromImageId, null);
      assert.equal(job2.model, TEXT_MODEL);
      assert.equal(state.openReads, 0);
    });

    await t.test("continuation plus 4 attachments is 400 without quota", async () => {
      await reset();
      const user = await newUser();
      const job1 = await finish(await service.accept(user._id, nextKey(), "Synthetic one"));
      const before = await reserved(user._id);
      await assert.rejects(
        service.accept(user._id, nextKey(), "Synthetic overflow", undefined, await attachments(4), undefined, job1.threadId),
        isCode("INVALID_REFERENCE_IMAGE", 400),
      );
      assert.equal(await reserved(user._id), before);
      assert.equal(await GenerationModel.countDocuments({ userId: user._id }), 1);
      assert.equal((await ThreadModel.findById(job1.threadId))!.activeGenerationId, null);
      const three = await service.accept(user._id, nextKey(), "Synthetic three attachments", undefined, await attachments(3), undefined, job1.threadId);
      assert.ok(three);
      assert.equal(three.referenceImages.length, 4);
      assert.equal(three.referenceImages[0].sha256, digest(png));
      assert.equal(String(three.continuedFromImageId), String(job1.imageId));
      assert.equal((await finish(three)).status, "succeeded");
      assert.deepEqual(state.providerImageCounts, [0, 4]);
    });

    await t.test("no continuation plus 4 attachments accepted", async () => {
      await reset();
      const user = await newUser();
      const thread = await ThreadModel.create({ userId: user._id, title: "Empty thread", lastActivityAt: new Date() });
      const job = await service.accept(user._id, nextKey(), "Synthetic four attachments", undefined, await attachments(4), undefined, thread._id);
      assert.ok(job);
      assert.equal(job.continuedFromImageId, null);
      assert.equal(job.model, REFERENCE_MODEL);
      assert.equal(job.referenceImages.length, 4);
    });

    await t.test("storage read failure is CONTINUATION_IMAGE_UNAVAILABLE without quota or job", async () => {
      await reset();
      const user = await newUser();
      const job1 = await finish(await service.accept(user._id, nextKey(), "Synthetic one"));
      const before = await reserved(user._id);
      state.failRead = true;
      await assert.rejects(
        service.accept(user._id, nextKey(), "Synthetic unreadable", undefined, undefined, undefined, job1.threadId),
        isCode("CONTINUATION_IMAGE_UNAVAILABLE", 503),
      );
      assert.equal(await reserved(user._id), before);
      assert.equal(await GenerationModel.countDocuments({ userId: user._id }), 1);
      assert.equal((await ThreadModel.findById(job1.threadId))!.activeGenerationId, null);
      assert.equal((await UserModel.findById(user._id))!.activeGenerationCount, 0);
    });

    await t.test("replay same key does not re-pick continuation", async () => {
      await reset();
      const user = await newUser();
      const job1 = await finish(await service.accept(user._id, nextKey(), "Synthetic one"));
      const key = nextKey();
      const extra = await attachments(1);
      const job2 = await service.accept(user._id, key, "Synthetic replay", undefined, extra, undefined, job1.threadId);
      assert.ok(job2);
      assert.equal(job2.referenceImages.length, 2);
      const readsAfterAccept = state.openReads;
      await ImageModel.updateOne({ _id: job1.imageId }, { $set: { deletedAt: new Date(), storageDeletionStatus: "pending" } });
      const replay = await service.accept(user._id, key, "Synthetic replay", undefined, extra, undefined, job1.threadId);
      assert.equal(String(replay!._id), String(job2._id));
      // Replay of a text-only continuation (single saved hash is the continuation image).
      const job3Key = nextKey();
      await finish(job2);
      const job3 = await service.accept(user._id, job3Key, "Synthetic replay text", undefined, undefined, undefined, job1.threadId);
      assert.ok(job3?.continuedFromImageId);
      assert.ok(job3.referenceImage);
      const reads = state.openReads;
      const replay3 = await service.accept(user._id, job3Key, "Synthetic replay text", undefined, undefined, undefined, job1.threadId);
      assert.equal(String(replay3!._id), String(job3._id));
      assert.equal(state.openReads, reads);
      assert.ok(readsAfterAccept >= 1);
      assert.equal(await reserved(user._id), 3);
    });

    await t.test("deleting continuation image after accept still succeeds", async () => {
      await reset();
      const user = await newUser();
      const job1 = await finish(await service.accept(user._id, nextKey(), "Synthetic one"));
      const job2 = await service.accept(user._id, nextKey(), "Synthetic two", undefined, undefined, undefined, job1.threadId);
      assert.ok(job2?.continuedFromImageId);
      const continued = (await ImageModel.findById(job1.imageId))!;
      await ImageModel.updateOne({ _id: job1.imageId }, { $set: { deletedAt: new Date(), storageDeletionStatus: "pending" } });
      await service.cleanup();
      // The worker must use the checkpoint snapshot, not storage: the object is gone and no read happens.
      assert.equal(objects.has(continued.storage.key), false);
      const reads = state.openReads;
      const done = await finish(job2);
      assert.equal(done.status, "succeeded");
      assert.equal(state.openReads, reads);
      assert.deepEqual(state.providerImageCounts, [0, 1]);
    });

    await t.test("busy thread is THREAD_BUSY before any storage read", async () => {
      await reset();
      const user = await newUser();
      const job1 = await finish(await service.accept(user._id, nextKey(), "Synthetic one"));
      const active = await service.accept(user._id, nextKey(), "Synthetic active", undefined, undefined, undefined, job1.threadId);
      assert.ok(active?.continuedFromImageId);
      const reads = state.openReads;
      const before = await reserved(user._id);
      await assert.rejects(
        service.accept(user._id, nextKey(), "Synthetic busy", undefined, undefined, undefined, job1.threadId),
        isCode("THREAD_BUSY", 409),
      );
      assert.equal(state.openReads, reads);
      assert.equal(await reserved(user._id), before);
      assert.equal(String((await ThreadModel.findById(job1.threadId))!.activeGenerationId), String(active._id));
    });

    await t.test("newer image finished during selection never yields the older image", async () => {
      await reset();
      const user = await newUser();
      const job1 = await finish(await service.accept(user._id, nextKey(), "Synthetic one"));
      const threadId = job1.threadId;
      let newer: Types.ObjectId | null = null;
      // While B reads its selected (older) image, another job in the thread is accepted and succeeds.
      state.onRead = async () => {
        const other = await finish(await service.accept(user._id, nextKey(), "Synthetic newer", undefined, undefined, undefined, threadId));
        assert.equal(other.status, "succeeded");
        newer = other.imageId;
      };
      const before = await reserved(user._id);
      const outcome = await service.accept(user._id, nextKey(), "Synthetic racing", undefined, undefined, undefined, threadId)
        .then((job) => ({ job, error: null as unknown }), (error: unknown) => ({ job: null, error }));
      assert.ok(newer);
      if (outcome.job) {
        assert.equal(String(outcome.job.continuedFromImageId), String(newer));
      } else {
        assert.ok(isCode("THREAD_BUSY", 409)(outcome.error));
        assert.equal(await reserved(user._id), before + 1);
        assert.equal(await GenerationModel.countDocuments({ userId: user._id }), 2);
        assert.equal((await ThreadModel.findById(threadId))!.activeGenerationId, null);
        assert.equal((await UserModel.findById(user._id))!.activeGenerationCount, 0);
      }
    });

    await t.test("seed image used for first job in forked thread", async () => {
      await reset();
      const user = await newUser();
      const seed = await syntheticImage(user._id);
      const thread = await ThreadModel.create({ userId: user._id, title: "Forked", lastActivityAt: new Date(), seedImageId: seed._id });
      const job = await service.accept(user._id, nextKey(), "Synthetic forked", undefined, undefined, undefined, thread._id);
      assert.ok(job);
      assert.equal(String(job.continuedFromImageId), String(seed._id));
      assert.equal(job.model, REFERENCE_MODEL);

      const deletedSeed = await syntheticImage(user._id);
      await ImageModel.updateOne({ _id: deletedSeed._id }, { $set: { deletedAt: new Date() } });
      const deletedThread = await ThreadModel.create({ userId: user._id, title: "Deleted seed", lastActivityAt: new Date(), seedImageId: deletedSeed._id });
      const textJob = await service.accept(user._id, nextKey(), "Synthetic deleted seed", undefined, undefined, undefined, deletedThread._id);
      assert.ok(textJob);
      assert.equal(textJob.continuedFromImageId, null);
      assert.equal(textJob.model, TEXT_MODEL);

      const other = await newUser();
      const foreignSeed = await syntheticImage(other._id);
      const foreignThread = await ThreadModel.create({ userId: user._id, title: "Foreign seed", lastActivityAt: new Date(), seedImageId: foreignSeed._id });
      const foreignJob = await service.accept(user._id, nextKey(), "Synthetic foreign seed", undefined, undefined, undefined, foreignThread._id);
      assert.ok(foreignJob);
      assert.equal(foreignJob.continuedFromImageId, null);
      assert.equal(foreignJob.model, TEXT_MODEL);
    });
  } finally {
    await mongoose.disconnect();
    await repl.stop();
    await rm(temp, { recursive: true, force: true });
  }
});
