import assert from "node:assert/strict";
import { test } from "node:test";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import mongoose, { Types } from "mongoose";
import sharp from "sharp";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { createApp } from "../../src/app.js";
import {
  createDeclaredIndexes,
  UserModel,
  ImageModel,
  GenerationModel,
  DailyUsageModel,
  ThreadModel,
} from "../../src/models/index.js";
import { GenerationService } from "../../src/modules/generations/service.js";
import { CloudflarePromptTranslator } from "../../src/providers/prompt-translation.js";
import { PROMPT_TERM_REVISION } from "../../src/providers/prompt-terms.js";
import { AppError } from "../../src/errors/app-error.js";
import {
  StorageRegistry,
  type ImageStorage,
  type StoredObject,
} from "../../src/storage/storage.js";

test(
  "real replica set: one inference, quota races, storage recovery, ownership and history",
  { timeout: 180000 },
  async () => {
    const repl = await MongoMemoryReplSet.create({
      binary: { version: "8.2.6" },
      replSet: { count: 1 },
    });
    const temp = await mkdtemp(join(tmpdir(), "flux-product-test-"));
    let server: ReturnType<ReturnType<typeof createApp>["listen"]> | undefined;
    try {
      await mongoose.connect(repl.getUri("flux_product_test"));
      await createDeclaredIndexes();
      const png = await sharp({
        create: { width: 64, height: 64, channels: 3, background: "#224466" },
      })
        .png()
        .toBuffer();
      let calls = 0,
        puts = 0,
        failStorage = false;
      const objects = new Map<string, Buffer>();
      const storage: ImageStorage = {
        async put(key, bytes) {
          puts++;
          if (failStorage) throw new Error("simulated outage");
          objects.set(key, bytes);
          return {
            provider: "test",
            accountAlias: "isolated",
            key,
            deliveryMode: "private",
          };
        },
        async openRead(object) {
          assert.ok(objects.has(object.key));
          return Readable.from(objects.get(object.key)!);
        },
        async delete(object) {
          objects.delete(object.key);
        },
      };
      const service = new GenerationService(
        {
          async generate() {
            calls++;
            return png;
          },
        },
        storage,
        { userLimit: 5, appLimit: 20, cooldownMs: 0, checkpointDir: temp },
      );
      server = createApp(
        { frontendOrigin: "http://localhost:5173", jwtSecret: "integration-test-secret-do-not-use-outside-tests-0123456789" },
        {
          generations: service,
          registry: new StorageRegistry(new Map([["test:isolated", storage]])),
        },
      ).listen(0, "127.0.0.1");
      await once(server, "listening");
      const address = server.address();
      assert.ok(address && typeof address !== "string");
      const base = "http://127.0.0.1:" + address.port + "/api/v1";
      async function account(email: string) {
        await fetch(base + "/auth/register", {
          method: "POST",
          headers: {
            Origin: "http://localhost:5173",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            displayName: "Test",
            email,
            password: "password-123",
          }),
        });
        const response = await fetch(base + "/auth/login", {
          method: "POST",
          headers: {
            Origin: "http://localhost:5173",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ email, password: "password-123" }),
        });
        const body = (await response.json()) as any;
        return {
          cookie: response.headers.get("set-cookie")!.split(";")[0],
          csrf: body.data.csrfToken,
        };
      }
      const a = await account("a@example.test"),
        b = await account("b@example.test");
      async function request(
        path: string,
        method = "GET",
        body?: unknown,
        user = a,
        key?: string,
      ) {
        return fetch(base + path, {
          method,
          headers: {
            Origin: "http://localhost:5173",
            Cookie: user.cookie,
            "X-CSRF-Token": user.csrf,
            ...(body ? { "Content-Type": "application/json" } : {}),
            ...(key ? { "Idempotency-Key": key } : {}),
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
      }
      assert.equal(
        (
          await request(
            "/generations",
            "POST",
            { prompt: " ".repeat(3) },
            a,
            "request-invalid-123",
          )
        ).status,
        400,
      );
      assert.equal(calls, 0);
      assert.equal(
        (
          await request(
            "/generations",
            "POST",
            { prompt: "😀".repeat(1025) },
            a,
            "request-utf16-invalid-123",
          )
        ).status,
        400,
      );
      assert.equal(calls, 0);
      const [first, second] = await Promise.all([
        request(
          "/generations",
          "POST",
          { prompt: "Một căn nhà" },
          a,
          "request-duplicate-123",
        ),
        request(
          "/generations",
          "POST",
          { prompt: "Một căn nhà" },
          a,
          "request-duplicate-123",
        ),
      ]);
      assert.equal(first.status, 202);
      assert.equal(second.status, 202);
      const job = ((await first.json()) as any).data;
      assert.equal(job.prompt, "Một căn nhà");
      assert.equal(((await second.json()) as any).data.id, job.id);
      assert.equal(await GenerationModel.countDocuments({}), 1);
      const usage = await DailyUsageModel.findOne({ scopeType: "user" });
      assert.equal(usage.reservedRequests, 1);
      const usageResponse = await request("/usage/me");
      assert.equal(usageResponse.status, 200);
      assert.equal(((await usageResponse.json()) as any).data.acceptedToday, 1);
      assert.equal(
        (
          await request(
            "/generations",
            "POST",
            { prompt: "different" },
            a,
            "request-duplicate-123",
          )
        ).status,
        409,
      );
      await service.runOnce();
      assert.equal(calls, 1);
      const completed = await GenerationModel.findById(job.id);
      assert.equal(completed.status, "succeeded");
      assert.equal(completed.originalPrompt, "Một căn nhà");
      assert.equal(completed.submittedPrompt, "Một căn nhà");
      const image = await ImageModel.findOne({ generationId: job.id });
      assert.ok(image);
      const storedImageDocument = await ImageModel.collection.findOne({ generationId: image!.generationId });
      const storedJobDocument = await GenerationModel.collection.findOne({ _id: new Types.ObjectId(job.id) });
      const persistedJson = JSON.stringify({ image: storedImageDocument, job: storedJobDocument });
      assert.doesNotMatch(persistedJson, /data:image\/|https:\/\/res\.cloudinary\.com/);
      assert.equal(storedImageDocument?.storage && typeof storedImageDocument.storage, "object");
      for (const [path, method, body] of [
        ["/images/" + image._id, "GET", undefined],
        ["/images/" + image._id + "/content", "GET", undefined],
        ["/images/" + image._id, "PATCH", { title: "hack" }],
        ["/images/" + image._id, "DELETE", undefined],
        ["/generations/" + job.id, "GET", undefined],
      ] as const)
        assert.equal((await request(path, method, body, b)).status, 404);
      assert.deepEqual(
        Buffer.from(
          await (
            await request("/images/" + image._id + "/download")
          ).arrayBuffer(),
        ),
        png,
      );
      assert.equal(
        (await request("/images/" + image._id, "PATCH", { title: "New name" }))
          .status,
        200,
      );
      assert.equal(
        (await request("/images/" + image._id, "DELETE")).status,
        204,
      );
      assert.equal((await request("/images/" + image._id)).status, 404);
      assert.equal((await request("/generations/" + job.id)).status, 200);
    const retainedHistory = await (await request("/generations/" + job.id)).json() as { data: { imageDeleted: boolean } };
    assert.equal(retainedHistory.data.imageDeleted, true);
      assert.equal(calls, 1);
      await service.cleanup();
      assert.equal(objects.size, 0);

      // Storage outage retains bytes; retry saving never calls provider again.
      failStorage = true;
      const next = await request(
        "/generations",
        "POST",
        { prompt: "Another image" },
        a,
        "request-saving-123",
      );
      const nextId = ((await next.json()) as any).data.id;
      await service.runOnce();
      assert.equal(calls, 2);
      assert.equal((await GenerationModel.findById(nextId)).status, "saving");
      failStorage = false;
      await GenerationModel.updateOne(
        { _id: nextId },
        { $set: { "lease.expiresAt": new Date(0) } },
      );
      // A new worker ID simulates a backend restart; it must use the durable
      // checkpoint and never ask the provider for this generation again.
      const restartedWorker = new GenerationService(
        {
          async generate() {
            throw new Error("restart must not call inference again");
          },
        },
        storage,
        { userLimit: 5, appLimit: 20, cooldownMs: 0, checkpointDir: temp },
      );
      await restartedWorker.runOnce();
      assert.equal(calls, 2);
      assert.equal(
        (await GenerationModel.findById(nextId)).status,
        "succeeded",
      );
      assert.equal(puts, 3);

      // If MongoDB rejects the metadata transaction after Cloudinary accepted
      // the image, keep the checkpoint and recover via the same storage ID.
      const dbFailureResponse = await request(
        "/generations",
        "POST",
        { prompt: "Recover after metadata transaction failure" },
        a,
        "request-db-failure-123",
      );
      const dbFailureId = ((await dbFailureResponse.json()) as any).data.id;
      const originalTransaction = mongoose.connection.transaction.bind(mongoose.connection);
      let rejectNextTransaction = true;
      (mongoose.connection as any).transaction = async (...args: unknown[]) => {
        if (rejectNextTransaction) {
          rejectNextTransaction = false;
          throw new Error("simulated database transaction outage after upload");
        }
        return (originalTransaction as (...values: unknown[]) => Promise<unknown>)(...args);
      };
      try {
        await service.runOnce();
      } finally {
        (mongoose.connection as any).transaction = originalTransaction;
      }
      assert.equal(calls, 3);
      assert.equal((await GenerationModel.findById(dbFailureId)).status, "saving");
      assert.equal(await ImageModel.countDocuments({ generationId: dbFailureId }), 0);
      await GenerationModel.updateOne(
        { _id: dbFailureId },
        { $set: { "lease.expiresAt": new Date(0) } },
      );
      await restartedWorker.runOnce();
      assert.equal(calls, 3);
      assert.equal((await GenerationModel.findById(dbFailureId)).status, "succeeded");
      assert.equal(await ImageModel.countDocuments({ generationId: dbFailureId }), 1);
      assert.equal(puts, 5);

      // Ambiguous dispatch is never retried, even if runOnce is invoked again.
      const uncertain = new GenerationService(
        {
          async generate() {
            calls++;
            throw new Error("network timeout");
          },
        },
        storage,
        { userLimit: 5, appLimit: 20, cooldownMs: 0, checkpointDir: temp },
      );
      const unknown = await uncertain.accept(
        (await UserModel.findOne({ email: "a@example.test" }))._id,
        "request-uncertain-123",
        "Unknown outcome",
      );
      await uncertain.runOnce();
      await uncertain.runOnce();
      assert.equal(calls, 4);
      assert.equal(
        (await GenerationModel.findById(unknown._id)).status,
        "needs_review",
      );

      const user = await UserModel.create({
        displayName: "Quota",
        email: "quota@example.test",
        passwordHash: "test-hash",
      });
      const one = new GenerationService(
        {
          async generate() {
            throw new Error("must not call");
          },
        },
        storage,
        { userLimit: 1, appLimit: 20, cooldownMs: 0, checkpointDir: temp },
      );
      const races = await Promise.allSettled([
        one.accept(user._id, "quota-request-key-1", "first"),
        one.accept(user._id, "quota-request-key-2", "second"),
      ]);
      assert.equal(
        races.filter((result) => result.status === "fulfilled").length,
        1,
      );
      assert.equal(
        await GenerationModel.countDocuments({ userId: user._id }),
        1,
      );
      await UserModel.updateOne(
        { _id: user._id },
        { $set: { activeGenerationCount: 0 } },
      );
      await ThreadModel.updateMany({}, { $set: { activeGenerationId: null } });
      await assert.rejects(
        one.accept(user._id, "quota-request-key-3", "third"),
        (error: unknown) =>
          error instanceof Error &&
          "code" in error &&
          error.code === "DAILY_LIMIT_REACHED",
      );
      assert.equal(
        await GenerationModel.countDocuments({ userId: user._id }),
        1,
      );
      const quotaCounter = await DailyUsageModel.findOne({
        scopeType: "user",
        scopeId: String(user._id),
      });
      assert.equal(quotaCounter!.reservedRequests, 1);

      const beforeDispatchUser = await UserModel.create({
        displayName: "Before dispatch",
        email: "before-dispatch@example.test",
        passwordHash: "test-hash",
      });
      const blockedPath = join(temp, "not-a-directory");
      await writeFile(blockedPath, "test");
      const noDispatch = new GenerationService(
        {
          async generate() {
            throw new Error("provider must not be called");
          },
        },
        storage,
        {
          userLimit: 5,
          appLimit: 20,
          cooldownMs: 0,
          checkpointDir: blockedPath,
        },
      );
      // Finish the queued quota test first, otherwise the worker correctly picks the oldest queue item.
      await GenerationModel.updateMany(
        { userId: user._id, status: "queued" },
        { $set: { status: "failed" } },
      );
      const beforeDispatchJob = await noDispatch.accept(
        beforeDispatchUser._id,
        "before-dispatch-key-123",
        "Never sent",
      );
      await noDispatch.runOnce();
      assert.equal(
        (await GenerationModel.findById(beforeDispatchJob!._id))!.status,
        "failed",
      );
      assert.equal(
        (await DailyUsageModel.findOne({
          scopeType: "user",
          scopeId: String(beforeDispatchUser._id),
        }))!.reservedRequests,
        0,
      );
      assert.equal(calls, 4);

      const translatedUser = await UserModel.create({
        displayName: "Translation test",
        email: "translation@example.test",
        passwordHash: "test-hash",
      });
      let translationCalls = 0;
      let translatedInferenceCalls = 0;
      const translationService = new GenerationService(
        {
          async generate(prompt) {
            translatedInferenceCalls++;
            assert.match(prompt, /^Hand-painted watercolor illustration on textured watercolor paper/);
            assert.match(prompt, /translucent washes of pigment, soft bleeding edges, visible brush strokes/);
            assert.ok(prompt.endsWith("A house beside an apple tree, a person walking a dog."));
            return png;
          },
        },
        storage,
        { userLimit: 5, appLimit: 20, cooldownMs: 0, checkpointDir: temp },
        undefined,
        true,
        new CloudflarePromptTranslator("test-account", "test-token", async (_url, init) => {
            translationCalls++;
            const prompt = JSON.parse(String(init?.body)).messages[1].content as string;
            if (prompt.includes("lỗi dịch"))
              return new Response("Translation failed safely.", { status: 503 });
            // Reproduce the real provider dropping the trailing watercolor clause.
            return new Response(JSON.stringify({ success: true, result: {
              response: "A house beside an apple tree, a person walking a dog.",
            } }));
        }),
        true,
      );
      await assert.rejects(
        translationService.accept(translatedUser._id, "translation-failure-key-123", "Một prompt lỗi dịch"),
        (error: unknown) => error instanceof AppError && error.code === "GENERATION_FAILED",
      );
      assert.equal(await GenerationModel.countDocuments({ userId: translatedUser._id }), 0);
      assert.equal(
        await DailyUsageModel.countDocuments({ scopeType: "user", scopeId: String(translatedUser._id) }),
        0,
      );
      assert.equal(translatedInferenceCalls, 0);

      // Decomposed Unicode from an input method still translates, while storage
      // and the replay fingerprint retain the exact original bytes.
      const sourcePrompt = "Ngôi nhà cạnh cây táo, một người dắt chó đi dạo, phong cách màu nước.".normalize("NFD");
      const translatedJob = await translationService.accept(
        translatedUser._id,
        "translation-success-key-123",
        sourcePrompt,
      );
      const replayedTranslatedJob = await translationService.accept(
        translatedUser._id,
        "translation-success-key-123",
        sourcePrompt,
      );
      assert.equal(replayedTranslatedJob!._id.toString(), translatedJob!._id.toString());
      assert.equal(translationCalls, 2);
      assert.equal(translatedJob!.originalPrompt, sourcePrompt);
      assert.match(translatedJob!.submittedPrompt, /^Hand-painted watercolor illustration on textured watercolor paper/);
      assert.ok(translatedJob!.submittedPrompt.endsWith("A house beside an apple tree, a person walking a dog."));
      assert.equal(translatedInferenceCalls, 0);
      assert.equal(
        (await DailyUsageModel.findOne({ scopeType: "user", scopeId: String(translatedUser._id) }))!.reservedRequests,
        1,
      );
      await translationService.runOnce();
      assert.equal(translatedInferenceCalls, 1);
      assert.equal((await GenerationModel.findById(translatedJob!._id))!.status, "succeeded");

      const stats = await request("/stats/me");
      assert.equal(stats.status, 200);
      assert.equal((await request("/images?cursor=bad")).status, 400);

      const cooldownUser = await UserModel.create({
        displayName: "Padding test", email: "padding@example.test", passwordHash: "test-hash",
      });
      let paddedInferenceCalls = 0, paddedSavingCalls = 0;
      const paddedService = new GenerationService({ async generate(prompt) {
        paddedInferenceCalls++;
        assert.match(prompt, /^Cinematic visual style/);
        return png;
      } }, { ...storage, async put(key, bytes, mime, owner) {
        paddedSavingCalls++;
        if (paddedSavingCalls === 1) throw new Error("Isolated storage outage");
        return storage.put(key, bytes, mime, owner);
      } }, { userLimit: 5, appLimit: 20, cooldownMs: 0, checkpointDir: temp });
      const selected = { aspectRatio: "16:9", style: "cinematic" } as const;
      const padded = await paddedService.accept(cooldownUser._id, "padding-request-key-1", "A house", selected);
      assert.equal(padded!.originalPrompt, "A house");
      // A literal prompt can equal another intent's serialized fingerprint input.
      // Equality of the stored payload/options must still reject this replay.
      await assert.rejects(paddedService.accept(cooldownUser._id, "padding-request-key-1", JSON.stringify(["A house", "16:9", "cinematic"])),
        (error: unknown) => error instanceof AppError && error.code === "IDEMPOTENCY_CONFLICT");
      assert.equal((await paddedService.accept(cooldownUser._id, "padding-request-key-1", "A house", selected))!._id.toString(), padded!._id.toString());
      for (const changed of [{ ...selected, aspectRatio: "9:16" as const }, { ...selected, style: "anime" as const }]) {
        await assert.rejects(paddedService.accept(cooldownUser._id, "padding-request-key-1", "A house", changed),
          (error: unknown) => error instanceof AppError && error.code === "IDEMPOTENCY_CONFLICT");
      }
      await paddedService.runOnce();
      assert.equal((await GenerationModel.findById(padded!._id))!.status, "saving");
      await GenerationModel.updateOne({ _id: padded!._id }, { $set: { "lease.expiresAt": new Date(0) } });
      await paddedService.runOnce();
      const framedImage = await ImageModel.findOne({ generationId: padded!._id });
      assert.ok(framedImage);
      assert.equal(framedImage.width * 9, framedImage.height * 16);
      assert.equal(framedImage.format, "png");
      assert.equal(paddedInferenceCalls, 1);
      assert.equal(paddedSavingCalls, 2);
      assert.equal((await DailyUsageModel.findOne({ scopeType: "user", scopeId: String(cooldownUser._id) }))!.reservedRequests, 1);
      for (const invalid of [{ aspectRatio: "2:1" }, { style: "unknown" }, { count: 8 }])
        assert.equal((await request("/generations", "POST", { prompt: "A house", ...invalid })).status, 400);

      const actualCooldownUser = await UserModel.create({
        displayName: "Prompt meaning", email: "meaning@example.test", passwordHash: "test-hash",
      });
      const meaningPrompt = "tạo giúp tôi một cậu bé đang cưỡi trên con trâu Việt Nam và thổi sáo trên 1 cánh đồng lúa chín";
      let meaningCalls = 0, meaningInferences = 0, omitMeaning = true, expectCyclo = false;
      const meaningService = new GenerationService({ async generate(prompt) {
        meaningInferences++;
        if (expectCyclo) {
          assert.match(prompt, /monkey is pedaling a Vietnamese cyclo/);
          assert.match(prompt, /passenger seat in front/);
          assert.doesNotMatch(prompt, /walking on a chain/);
        } else {
          assert.match(prompt, /riding a water buffalo/); assert.match(prompt, /playing a flute/);
          assert.match(prompt, /field of ripe rice/);
        }
        assert.doesNotMatch(prompt, /FLUXTERM|beetle|blasting/);
        return png;
      } }, storage, { userLimit: 5, appLimit: 20, cooldownMs: 0, checkpointDir: temp }, undefined, true,
      new CloudflarePromptTranslator("test-account", "test-token", async (_url, init) => {
        meaningCalls++;
        const markers = JSON.parse(String(init?.body)).messages[1].content.match(/FLUXTERM[A-F0-9]{8}X\d+END/g);
        assert.equal(markers.length, expectCyclo ? 1 : 3);
        return new Response(JSON.stringify({ success: true, result: { response: omitMeaning
          ? (expectCyclo ? "A monkey walking on a chain." : "A boy riding a beetle and blasting.")
          : (expectCyclo ? `One monkey is ${markers[0]}.` : `A boy is ${markers[0]} in Vietnam, ${markers[1]} in one ${markers[2]}.`) } }));
      }), true);
      const appBeforeMeaning = (await DailyUsageModel.findOne({ scopeType: "application", scopeId: "app", dateKey: new Date().toISOString().slice(0, 10) }))!.reservedRequests;
      await assert.rejects(meaningService.accept(actualCooldownUser._id, "meaning-request-key-1", meaningPrompt),
        (error: unknown) => error instanceof AppError && error.code === "PROMPT_TRANSLATION_INCOMPLETE" && error.statusCode === 422);
      assert.equal(await GenerationModel.countDocuments({ userId: actualCooldownUser._id }), 0);
      assert.equal(await DailyUsageModel.countDocuments({ scopeId: String(actualCooldownUser._id) }), 0);
      assert.equal((await UserModel.findById(actualCooldownUser._id))!.activeGenerationCount, 0);
      assert.equal((await DailyUsageModel.findOne({ scopeType: "application", scopeId: "app", dateKey: new Date().toISOString().slice(0, 10) }))!.reservedRequests, appBeforeMeaning);
      assert.equal(meaningInferences, 0);
      omitMeaning = false;
      const meaningful = await meaningService.accept(actualCooldownUser._id, "meaning-request-key-1", meaningPrompt);
      await meaningService.accept(actualCooldownUser._id, "meaning-request-key-1", meaningPrompt);
      assert.equal(meaningCalls, 2);
      assert.equal(meaningful!.originalPrompt, meaningPrompt);
      assert.equal((meaningful!.settings.promptTranslation as { revision: string }).revision, PROMPT_TERM_REVISION);
      assert.equal((meaningful!.settings.promptTranslation as { model: string }).model, "@cf/meta/llama-3.3-70b-instruct-fp8-fast");
      await meaningService.runOnce(); assert.equal(meaningInferences, 1);
      assert.equal((await GenerationModel.findById(meaningful!._id))!.status, "succeeded");

      expectCyclo = true; omitMeaning = true;
      const cycloPrompt = "giúp tôi tạo 1 bức ảnh về 1 con khỉ đang đạp xích lô";
      await assert.rejects(meaningService.accept(actualCooldownUser._id, "cyclo-request-key-123", cycloPrompt),
        (error: unknown) => error instanceof AppError && error.code === "PROMPT_TRANSLATION_INCOMPLETE");
      assert.equal(await GenerationModel.countDocuments({ userId: actualCooldownUser._id }), 1);
      assert.equal((await DailyUsageModel.findOne({ scopeId: String(actualCooldownUser._id) }))!.reservedRequests, 1);
      assert.equal(meaningInferences, 1);
      omitMeaning = false;
      const cycloJob = await meaningService.accept(actualCooldownUser._id, "cyclo-request-key-123", cycloPrompt);
      await meaningService.accept(actualCooldownUser._id, "cyclo-request-key-123", cycloPrompt);
      assert.equal(cycloJob!.originalPrompt, cycloPrompt);
      assert.equal(meaningCalls, 4);
      await meaningService.runOnce(); assert.equal(meaningInferences, 2);
      assert.equal((await GenerationModel.findById(cycloJob!._id))!.status, "succeeded");
      assert.equal((await DailyUsageModel.findOne({ scopeId: String(actualCooldownUser._id) }))!.reservedRequests, 2);

      const cooldownAccount = await UserModel.create({
        displayName: "Cooldown",
        email: "cooldown@example.test",
        passwordHash: "test-hash",
      });
      const cooldownService = new GenerationService(
        { async generate() { throw new Error("cooldown job must remain queued"); } },
        storage,
        { userLimit: 5, appLimit: 20, cooldownMs: 15000, checkpointDir: temp },
      );
      await cooldownService.accept(cooldownAccount._id, "cooldown-request-key-1", "first");
      await UserModel.updateOne({ _id: cooldownAccount._id }, { $set: { activeGenerationCount: 0 } });
      await ThreadModel.updateMany({}, { $set: { activeGenerationId: null } });
      await assert.rejects(
        cooldownService.accept(cooldownAccount._id, "cooldown-request-key-2", "second"),
        (error: unknown) => error instanceof Error && "code" in error && error.code === "GENERATION_IN_PROGRESS",
      );

      await DailyUsageModel.updateOne(
        { scopeType: "application", scopeId: "app", dateKey: new Date().toISOString().slice(0, 10) },
        { $set: { reservedRequests: 0 } },
      );
      const appQuotaService = new GenerationService(
        { async generate() { throw new Error("app quota jobs must remain queued"); } },
        storage,
        { userLimit: 5, appLimit: 1, cooldownMs: 0, checkpointDir: temp },
      );
      const appUsers = await UserModel.create([
        { displayName: "App one", email: "app-one@example.test", passwordHash: "test-hash" },
        { displayName: "App two", email: "app-two@example.test", passwordHash: "test-hash" },
      ]);
      await appQuotaService.accept(appUsers[0]._id, "app-quota-request-key-1", "first");
      await assert.rejects(
        appQuotaService.accept(appUsers[1]._id, "app-quota-request-key-2", "second"),
        (error: unknown) => error instanceof Error && "code" in error && error.code === "DAILY_LIMIT_REACHED",
      );
    } finally {
      if (server)
        await new Promise<void>((resolve) => server!.close(() => resolve()));
      await mongoose.disconnect();
      await repl.stop();
      await rm(temp, { recursive: true, force: true });
    }
  },
);
