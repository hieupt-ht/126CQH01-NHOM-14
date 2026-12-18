import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { VideoExperiment } from "../../src/modules/video/video.js";
import type { VideoStorage } from "../../src/modules/video/video-storage.js";
import type { StorageRegistry } from "../../src/storage/storage.js";
import type { ImageDocument } from "../../src/models/image.model.js";

test("video persists and stays owner scoped after the service restarts", { timeout: 180000 }, async () => {
  const repl = await MongoMemoryReplSet.create({ binary: { version: "8.2.6" }, replSet: { count: 1 } });
  try {
    await mongoose.connect(repl.getUri("video_persistence_test"));
    const owner = "671000000000000000000010", other = "671000000000000000000011", imageId = "671000000000000000000012";
    const image = { _id: imageId, userId: owner, format: "png", storage: {} } as unknown as ImageDocument;
    const registry = { forObject: () => ({ openRead: async () => Readable.from([Buffer.from("source")]) }) } as unknown as StorageRegistry;
    const bytes = Buffer.concat([Buffer.alloc(4), Buffer.from("ftypisom")]);
    const files = new Map<string, Buffer>();
    const storage = { put: async (id: string, _owner: string, data: Buffer) => { files.set(id, data); }, read: async (id: string) => files.get(id)!, remove: async (id: string) => { files.delete(id); } } as unknown as VideoStorage;
    let calls = 0;
    const generate = async () => { calls++; return bytes; };
    const service = new VideoExperiment("key", "model", registry, "hf_test", storage, generate);
    const job = await service.create(owner, "test-idempotency-key", image, "Tóc bay nhẹ", 3.5);
    let state = await service.get(owner, job.id);
    for (let i = 0; state.status === "processing" && i < 100; i++) { await new Promise(resolve => setTimeout(resolve, 10)); state = await service.get(owner, job.id); }
    assert.equal(state.status, "succeeded"); assert.equal(calls, 1);
    const restarted = new VideoExperiment("key", "model", registry, "hf_test", storage, generate);
    assert.equal((await restarted.get(owner, job.id)).status, "succeeded");
    assert.deepEqual(await restarted.content(owner, job.id), bytes);
    assert.equal((await restarted.list(owner, imageId))[0].prompt, "Tóc bay nhẹ");
    assert.equal((await restarted.list(other, imageId)).length, 0);
    await assert.rejects(restarted.content(other, job.id));
    assert.equal((await restarted.create(owner, "test-idempotency-key", image, "Tóc bay nhẹ", 3.5)).status, "succeeded");
    assert.equal(calls, 1);

    let soundCalls = 0;
    const withSoundBytes = Buffer.concat([bytes, Buffer.from("audio")]);
    const withSound = new VideoExperiment("key", "model", registry, "hf_test", storage, generate, "test-sound-key",
      async (_key, video, prompt) => {
        soundCalls++;
        assert.deepEqual(video, bytes);
        if (prompt === "Audio failure") throw new Error("mock provider failure");
        return withSoundBytes;
      }, { user: 2, app: 2 });
    const waitForPlayback = async (id: string) => {
      for (let i = 0; i < 200; i++) {
        const result = await withSound.get(owner, id);
        if (result.status !== "processing") return result;
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.fail("Video job did not finish");
    };
    const sound = await withSound.create(owner, "test-video-with-audio", image, "Mèo há miệng", 3.5, "Một tiếng mèo kêu");
    const ready = await waitForPlayback(sound.id);
    assert.equal(ready.status, "succeeded");
    assert.ok("contentId" in ready && ready.contentId);
    assert.deepEqual(await withSound.content(owner, ready.contentId), withSoundBytes);
    assert.deepEqual(await withSound.content(owner, sound.id), bytes);
    await assert.rejects(withSound.content(other, ready.contentId));
    assert.equal((await withSound.listForImages(owner, [imageId])).get(imageId)?.filter(item => item.contentUrl?.includes(ready.contentId)).length, 1);
    await withSound.create(owner, "test-video-with-audio", image, "Mèo há miệng", 3.5, "Một tiếng mèo kêu");
    assert.equal(soundCalls, 1);
    assert.equal(calls, 2);

    const failed = await withSound.create(owner, "test-failing-audio", image, "Mèo chạy", 3.5, "Audio failure");
    const fallback = await waitForPlayback(failed.id);
    assert.equal(fallback.status, "succeeded");
    assert.match(fallback.message ?? "", /Video gốc đã lưu/);
    assert.deepEqual(await withSound.content(owner, failed.id), bytes);
    await assert.rejects(withSound.addSound(owner, job.id, "test-limit-third-sound", "Another effect"), /hết lượt/);
    const freeSound = await withSound.addSound(owner, job.id, "test-free-wind-sound", "Tiếng gió nhẹ tự nhiên");
    assert.equal((await waitForPlayback(freeSound.id)).status, "succeeded");
    const freeMeow = await withSound.addSound(owner, job.id, "test-free-cat-sound", "Tiếng mèo kêu tự nhiên");
    assert.equal((await waitForPlayback(freeMeow.id)).status, "succeeded");
    assert.equal((await withSound.listForImages(owner, [imageId])).get(imageId)?.find(video => video.id === job.id)?.contentUrl,
      `/api/v1/video-experiment/${job.id}/content`);
    assert.equal((await withSound.listForImages(owner, [imageId])).get(imageId)?.find(video => video.id === freeMeow.id)?.sourceVideoId, job.id);
    await withSound.remove(other, job.id);
    assert.equal(files.has(job.id), true);
    await withSound.remove(owner, freeMeow.id);
    assert.equal(files.has(freeMeow.id), false);
    assert.equal(files.has(job.id), true);
    await withSound.remove(owner, job.id);
    assert.equal(files.has(job.id), false);
    assert.equal(files.has(freeSound.id), false);
    await assert.rejects(withSound.content(owner, job.id));
    assert.ok(!(await withSound.listForImages(owner, [imageId])).get(imageId)?.some(video => video.id === job.id));
    await withSound.remove(owner, job.id);

    let sourceAvailable = false;
    const retryRegistry = { forObject: () => ({ openRead: async () => {
      if (!sourceAvailable) throw new Error("mock storage unavailable");
      return Readable.from([Buffer.from("source")]);
    } }) } as unknown as StorageRegistry;
    const retryService = new VideoExperiment("key", "model", retryRegistry, "hf_test", storage,
      async (_token, _source, _mime, prompt, _connect, _download, seconds) => {
        calls++;
        assert.equal(prompt, "Ông già Noel gật đầu");
        assert.equal(seconds, 5);
        return bytes;
      });
    const beforeRetry = calls;
    const original = await retryService.create(owner, "test-source-retry-key", image, "Ông già Noel gật đầu", 5);
    const waitForRetry = async () => {
      for (let i = 0; i < 100; i++) {
        const result = await retryService.get(owner, original.id);
        if (result.status !== "processing") return result;
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.fail("Retry did not finish");
    };
    assert.equal((await waitForRetry()).status, "failed");
    assert.equal(calls, beforeRetry);
    await assert.rejects(retryService.retry(other, original.id, image), /Không thể thử lại/);
    await assert.rejects(retryService.retry(owner, original.id, { ...image, _id: job.id } as unknown as ImageDocument), /Không thể thử lại/);
    sourceAvailable = true;
    const attempts = await Promise.allSettled([retryService.retry(owner, original.id, image), retryService.retry(owner, original.id, image)]);
    assert.deepEqual(attempts.filter(result => result.status === "fulfilled").map(result => result.value.id), [original.id]);
    assert.equal((await waitForRetry()).status, "succeeded");
    assert.equal(calls, beforeRetry + 1);
    await assert.rejects(retryService.retry(owner, original.id, image), /Không thể thử lại/);

  } finally { await mongoose.disconnect(); await repl.stop(); }
});
