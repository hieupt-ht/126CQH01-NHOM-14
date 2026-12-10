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
    const storage = { put: async (id: string, _owner: string, data: Buffer) => { files.set(id, data); }, read: async (id: string) => files.get(id)! } as unknown as VideoStorage;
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
  } finally { await mongoose.disconnect(); await repl.stop(); }
});
