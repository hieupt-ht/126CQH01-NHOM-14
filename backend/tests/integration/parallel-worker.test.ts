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
import type { ImageProvider } from "../../src/providers/cloudflare.js";
import type { ImageStorage } from "../../src/storage/storage.js";

/** Provider stub whose calls block until the test opens the gate; counts concurrency. */
function gatedProvider(png: Buffer) {
  let open!: () => void;
  const gate = new Promise<void>((resolve) => { open = resolve; });
  const state = { calls: 0, active: 0, maxActive: 0 };
  const provider: ImageProvider = {
    async generate() {
      state.calls++;
      state.active++;
      state.maxActive = Math.max(state.maxActive, state.active);
      try {
        await gate;
        return png;
      } finally {
        state.active--;
      }
    },
  };
  return { provider, state, release: () => open() };
}

async function waitFor(predicate: () => boolean | Promise<boolean>, label: string, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (!(await predicate())) {
    if (Date.now() > deadline) throw new Error("Timed out waiting for " + label);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

test("parallel generation worker", { timeout: 180000 }, async (t) => {
  const repl = await MongoMemoryReplSet.create({ binary: { version: "8.2.6" }, replSet: { count: 1 } });
  const temp = await mkdtemp(join(tmpdir(), "flux-parallel-worker-"));
  try {
    await mongoose.connect(repl.getUri("flux_parallel_worker_test"));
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
    const make = (provider: ImageProvider, workerConcurrency?: number) =>
      new GenerationService(provider, storage, {
        userLimit: 10, appLimit: 100, cooldownMs: 0, checkpointDir: join(temp, "checkpoints"), workerConcurrency,
      });
    let userNumber = 0;
    const newUser = () => UserModel.create({
      displayName: "Parallel worker fixture", email: `parallel-worker-${userNumber++}@example.test`, passwordHash: "unused-fixture-hash",
    });
    async function reset() {
      await Promise.all([UserModel, ThreadModel, GenerationModel, DailyUsageModel, ImageModel].map((model) => model.deleteMany({})));
    }
    const acceptForNewUser = async (service: GenerationService, key: string) => {
      const user = await newUser();
      const job = await service.accept(user._id, key, "Synthetic parallel prompt " + key);
      assert.ok(job);
      return job._id as Types.ObjectId;
    };
    const statusOf = async (id: Types.ObjectId) => (await GenerationModel.findById(id))!.status;

    await t.test("three jobs in three threads run concurrently", async () => {
      await reset();
      const gated = gatedProvider(png);
      const service = make(gated.provider, 3);
      try {
        const ids = [];
        for (let index = 0; index < 3; index++) ids.push(await acceptForNewUser(service, `parallel-three-key-${index}`));
        assert.equal(new Set((await GenerationModel.find()).map((job) => String(job.threadId))).size, 3);
        service.start();
        await waitFor(() => gated.state.active === 3, "three concurrent provider calls");
        const fourth = await acceptForNewUser(service, "parallel-three-key-3");
        // Every slot is busy, so the fourth job must stay queued.
        await new Promise((resolve) => setTimeout(resolve, 300));
        assert.equal(await statusOf(fourth), "queued");
        assert.equal(gated.state.calls, 3);
        gated.release();
        ids.push(fourth);
        await waitFor(async () => (await GenerationModel.countDocuments({ _id: { $in: ids }, status: "succeeded" })) === 4, "all four jobs succeeded");
        assert.equal(gated.state.calls, 4);
        assert.equal(gated.state.maxActive, 3);
        assert.equal(await ImageModel.countDocuments(), 4);
      } finally {
        gated.release();
        await service.stop();
      }
    });

    await t.test("stop waits for in-flight jobs", async () => {
      await reset();
      const gated = gatedProvider(png);
      const service = make(gated.provider, 3);
      try {
        const ids = [await acceptForNewUser(service, "parallel-stop-key-0"), await acceptForNewUser(service, "parallel-stop-key-1")];
        service.start();
        await waitFor(() => gated.state.active === 2, "two concurrent provider calls");
        let stopped = false;
        const stopping = service.stop().then(() => { stopped = true; });
        await new Promise((resolve) => setTimeout(resolve, 100));
        assert.equal(stopped, false, "stop must wait for in-flight jobs");
        gated.release();
        await stopping;
        assert.equal(await GenerationModel.countDocuments({ _id: { $in: ids }, status: "processing" }), 0);
        assert.equal(await GenerationModel.countDocuments({ _id: { $in: ids }, status: "succeeded" }), 2);
        assert.equal(gated.state.calls, 2);
      } finally {
        gated.release();
        await service.stop();
      }
    });

    await t.test("concurrency 1 keeps sequential behavior", async () => {
      await reset();
      const gated = gatedProvider(png);
      const service = make(gated.provider);
      try {
        const ids = [await acceptForNewUser(service, "parallel-seq-key-0"), await acceptForNewUser(service, "parallel-seq-key-1")];
        service.start();
        await waitFor(() => gated.state.active === 1, "one provider call");
        await new Promise((resolve) => setTimeout(resolve, 300));
        assert.equal(gated.state.active, 1);
        assert.equal(await GenerationModel.countDocuments({ _id: { $in: ids }, status: "queued" }), 1);
        gated.release();
        await waitFor(async () => (await GenerationModel.countDocuments({ _id: { $in: ids }, status: "succeeded" })) === 2, "both jobs succeeded");
        assert.equal(gated.state.maxActive, 1);
        assert.equal(gated.state.calls, 2);
      } finally {
        gated.release();
        await service.stop();
      }
    });
  } finally {
    await mongoose.disconnect();
    await repl.stop();
    await rm(temp, { recursive: true, force: true });
  }
});
