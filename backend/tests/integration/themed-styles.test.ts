import assert from "node:assert/strict";
import { test } from "node:test";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import mongoose from "mongoose";
import sharp from "sharp";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { createApp } from "../../src/app.js";
import { createDeclaredIndexes, GenerationModel, ImageModel } from "../../src/models/index.js";
import { GenerationService } from "../../src/modules/generations/service.js";
import { IMAGE_STYLES, applyImageStyle } from "../../src/modules/generations/presentation.js";
import { CloudflareProvider } from "../../src/providers/cloudflare.js";
import { CloudflarePromptTranslator } from "../../src/providers/prompt-translation.js";
import { StorageRegistry, type ImageStorage } from "../../src/storage/storage.js";
import { submitGeneration } from "../../../frontend/src/services/generationSubmission.js";
import { styleOptions } from "../../../frontend/src/domain/generationOptions.js";

test("frontend submission through HTTP, DB and FLUX adapter for eight themes plus legacy styles", { timeout: 180_000 }, async context => {
  // Disposable replica set only. This test never reads .env or uses a cloud transport.
  const repl = await MongoMemoryReplSet.create({ binary: { version: "8.2.6" }, replSet: { count: 1 } });
  const checkpointDir = await mkdtemp(join(tmpdir(), "flux-themed-styles-"));
  const originalFetch = globalThis.fetch;
  const storageDescriptor = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  let server: ReturnType<ReturnType<typeof createApp>["listen"]> | undefined;
  try {
    await mongoose.connect(repl.getUri("flux_themed_styles_test"));
    await createDeclaredIndexes();
    assert.deepEqual(styleOptions.map(item => item.value), [...IMAGE_STYLES]);
    const original = "Một ngôi nhà nhỏ bên lối đi, góc nhìn rộng";
    // Reconstructed from the stored live job after the old preset prefix.
    // M2M100 changed "beside a walkway" to "on the sidewalk"; this is not
    // a fixture asserting that the live translation is fully faithful.
    const translated = "A small house on the sidewalk, wide view.";
    const familyOriginal = "Một gia đình ba người chụp chân dung trước hiên nhà ngày Tết";
    const familyTranslated = "A family of three posing for a portrait in front of the house porch during Tet.";
    const santaOriginal = "tạo cho tôi ảnh ông già noel đang cưỡi bầy tuần lộc bay giữa trời rồi phát quà rơi xuống";
    const santaTranslated = "An image of Santa Claus riding a herd of reindeer, flying in the open sky, dropping gifts downward.";
    const fruitOriginal = "tạo cho tôi một trái dâu";
    const fruitControl = "một quả dâu tây chín đỏ";
    const centeredFruit = "một quả dâu tây chín đỏ ở giữa khung hình";
    const fruitTranslated = "An image of one berry.";
    const fruitControlTranslated = "An image of one ripe red strawberry.";
    const centeredFruitTranslated = "An image of one ripe red strawberry centered in the frame.";
    const isolatedFruit = "một quả dâu tây duy nhất trên nền trắng";
    const babyFruit = "một em bé cầm một quả dâu tây";
    const isolatedFruitTranslated = "Exactly one strawberry, the only subject, on a white background.";
    const babyFruitTranslated = "One baby holding one strawberry.";
    const guardedTranslator = new CloudflarePromptTranslator("test", "test", async (_url, options) => {
      const masked = JSON.parse(String(options?.body)).text;
      const terms = masked.match(/FLUXTERM[A-F0-9]{8}X\d+END/g) ?? [];
      if (masked.includes("duy nhất trên nền trắng")) {
        assert.equal(terms.length, 1);
        return new Response(JSON.stringify({ result: { translated_text: `Exactly ${terms[0]}, the only subject, on a white background.` } }));
      }
      if (masked.includes("một em bé cầm")) {
        assert.equal(terms.length, 1);
        return new Response(JSON.stringify({ result: { translated_text: `One baby holding ${terms[0]}.` } }));
      }
      if (terms.length === 1 || terms.length === 2) {
        // Reproduce the observed live mistranslation, not a pre-corrected fixture.
        return new Response(JSON.stringify({ result: { translated_text: `Created by ${terms.join(" ")}` } }));
      }
      assert.equal(terms.length, 4);
      return new Response(JSON.stringify({ result: {
        translated_text: `An image of ${terms[0]} ${terms[1]}, ${terms[2]}, ${terms[3]}.`,
      } }));
    });
    const bytes = await sharp({ create: { width: 64, height: 48, channels: 3, background: "#224466" } }).png().toBuffer();
    const providerPrompts: string[] = [];
    const provider = new CloudflareProvider("isolated-test", "fake-test-token", async (url, options) => {
      assert.match(String(url), /\/ai\/run\/@cf\/black-forest-labs\/flux-1-schnell$/);
      const payload = JSON.parse(String(options?.body));
      assert.equal(payload.steps, 4);
      assert.equal(payload.image, undefined);
      assert.equal(payload.images, undefined);
      providerPrompts.push(payload.prompt);
      return new Response(JSON.stringify({ success: true, result: { image: bytes.toString("base64") } }));
    });
    const objects = new Map<string, Buffer>();
    const storage: ImageStorage = {
      async put(key, content) {
        objects.set(key, content);
        return { provider: "test", accountAlias: "themes", key, deliveryMode: "private" };
      },
      async openRead(object) { return Readable.from(objects.get(object.key)!); },
      async delete() { throw Error("Unexpected deletion"); },
    };
    const registry = new StorageRegistry(new Map([["test:themes", storage]]));
    const translator = {
      model: "test/translator", revision: "fixture",
      async translateVietnameseToEnglish(prompt: string) {
        if ([santaOriginal, fruitOriginal, fruitControl, centeredFruit, isolatedFruit, babyFruit].includes(prompt)) return guardedTranslator.translateVietnameseToEnglish(prompt);
        if (prompt === familyOriginal) return familyTranslated;
        assert.equal(prompt, original);
        return translated;
      },
    };
    const service = new GenerationService(provider, storage,
      // Test-only limits leave room for all fixture cases; no local .env is read.
      { userLimit: 30, appLimit: 30, cooldownMs: 0, checkpointDir }, registry, true, translator, true);
    const origin = "http://localhost:5173";
    server = createApp({ frontendOrigin: origin, jwtSecret: "isolated-themes-test-secret-at-least-32-bytes" },
      { generations: service, registry }).listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const base = `http://127.0.0.1:${address.port}`;
    const credentials = { displayName: "Theme fixture", email: "theme@example.test", password: "isolated-password-123" };
    const headers = { Origin: origin, "Content-Type": "application/json" };
    const register = await originalFetch(base + "/api/v1/auth/register", { method: "POST", headers, body: JSON.stringify(credentials) });
    assert.equal(register.status, 201);
    const login = await originalFetch(base + "/api/v1/auth/login", { method: "POST", headers,
      body: JSON.stringify({ email: credentials.email, password: credentials.password }) });
    assert.equal(login.status, 200);
    const cookie = login.headers.get("set-cookie")!.split(";")[0];
    const account = (await login.json()).data;
    const localStorage = new Map<string, string>();
    Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: {
      getItem: (key: string) => localStorage.get(key) ?? null,
      setItem: (key: string, value: string) => { localStorage.set(key, value); },
      removeItem: (key: string) => { localStorage.delete(key); },
    } });
    const submissions: Record<string, string>[] = [];
    globalThis.fetch = async (input, options) => {
      // Frontend API uses relative paths. Restrict every request to this disposable server.
      assert.ok(String(input).startsWith("/api/v1/"));
      const requestHeaders = new Headers(options?.headers);
      requestHeaders.set("Cookie", cookie);
      requestHeaders.set("Origin", origin);
      if (options?.method === "POST") submissions.push(JSON.parse(String(options.body)));
      return originalFetch(base + input, { ...options, headers: requestHeaders });
    };
    const markers = {
      winter: /snow.*cold/i, christmas: /decorated Christmas tree.*gifts/i,
      tet: /(?=.*Vietnamese Tet)(?=.*banh chung)(?=.*lucky-money)/i, spring: /blooming flowers.*young green/i,
      summer: /warm sunlight.*vivid summer colors/i, autumn: /yellow, orange and red leaves/i,
      fairytale: /enchanted.*magical flowers/i, space: /Outer-space.*planet.*stars.*nebulae/i,
      watercolor: /watercolor/i, none: /A small house/,
    } as const;
    const cases = (Object.keys(markers) as (keyof typeof markers)[]).map(style => ({ style, original, translated }));
    cases.push({ style: "tet", original: familyOriginal, translated: familyTranslated });
    cases.push({ style: "spring", original: santaOriginal, translated: santaTranslated });
    cases.push({ style: "none", original: santaOriginal, translated: santaTranslated });
    cases.push({ style: "none", original: fruitOriginal, translated: fruitTranslated });
    cases.push({ style: "spring", original: fruitOriginal, translated: fruitTranslated });
    cases.push({ style: "none", original: fruitControl, translated: fruitControlTranslated });
    cases.push({ style: "summer", original: fruitOriginal, translated: fruitTranslated });
    cases.push({ style: "none", original: centeredFruit, translated: centeredFruitTranslated });
    cases.push({ style: "summer", original: centeredFruit, translated: centeredFruitTranslated });
    for (const style of ["none", "summer"] as const) {
      cases.push({ style, original: isolatedFruit, translated: isolatedFruitTranslated });
      cases.push({ style, original: babyFruit, translated: babyFruitTranslated });
    }
    for (const { style, original: scene, translated: translatedScene } of cases) {
      await context.test(style + (scene === familyOriginal ? " family portrait" : scene === santaOriginal ? " Santa" : scene === fruitOriginal ? " berry" : scene === fruitControl ? " strawberry" : scene === centeredFruit ? " centered strawberry" : scene === isolatedFruit ? " sole strawberry on white" : scene === babyFruit ? " baby holding strawberry" : ""), async () => {
        const before = providerPrompts.length;
        const job = await submitGeneration({ userId: account.user.id, prompt: scene,
          aspectRatio: "4:3", style, referenceImage: [], threadId: null,
          pending: null, onPendingChange: () => undefined });
        assert.equal(submissions.at(-1)!.style, style);
        assert.equal(submissions.at(-1)!.prompt, scene);
        assert.equal(submissions.at(-1)!.referenceImage, undefined);
        assert.equal(submissions.at(-1)!.referenceImageSha256, undefined);
        assert.equal(submissions.at(-1)!.threadId, undefined);
        assert.equal(job.style, style);
        assert.equal(job.prompt, scene);
        assert.ok(job.threadId);
        const stored = await GenerationModel.findById(job.id);
        assert.equal(stored!.originalPrompt, scene);
        assert.equal(stored!.submittedPrompt, applyImageStyle(translatedScene, style));
        if (style === "tet" || style === "spring" || style === "summer") {
          assert.ok(stored!.submittedPrompt.startsWith(translatedScene + "\n\n"));
        } else assert.ok(stored!.submittedPrompt.endsWith(translatedScene));
        if (style === "tet") {
          assert.match(stored!.submittedPrompt, /Include people only when the scene description explicitly requests them/);
          context.diagnostic("Tet final prompt (" + (scene === familyOriginal ? "family" : "house") + "): " + stored!.submittedPrompt);
        }
        if (scene === santaOriginal) {
          assert.equal(stored!.referenceImage, null);
          assert.equal(stored!.referenceImages?.length ?? 0, 0);
          assert.equal(stored!.continuedFromImageId, null);
          assert.match(stored!.submittedPrompt, /Santa Claus riding a herd of reindeer/);
          assert.match(stored!.submittedPrompt, /flying in the open sky/);
          assert.match(stored!.submittedPrompt, /dropping gifts downward/);
          assert.doesNotMatch(stored!.submittedPrompt, /turtle|sleigh|FLUXTERM/i);
          context.diagnostic("Santa final prompt (" + style + "): " + stored!.submittedPrompt);
        }
        if ([fruitOriginal, fruitControl, centeredFruit].includes(scene)) {
          assert.equal(stored!.referenceImage, null);
          assert.equal(stored!.referenceImages?.length ?? 0, 0);
          assert.equal(stored!.continuedFromImageId, null);
          assert.equal(stored!.model, "@cf/black-forest-labs/flux-1-schnell");
          assert.match(stored!.submittedPrompt, /one (?:berry|ripe red strawberry)/);
          assert.doesNotMatch(stored!.submittedPrompt, /bride|person|horse/i);
          assert.doesNotMatch(translatedScene, /riding/i);
          assert.doesNotMatch(stored!.submittedPrompt, /Created by/i);
          if (scene === centeredFruit) assert.match(stored!.submittedPrompt, /one ripe red strawberry centered in the frame/);
          context.diagnostic("Fruit final prompt (" + style + "): " + stored!.submittedPrompt);
        }
        if (scene === isolatedFruit || scene === babyFruit) {
          assert.equal(stored!.continuedFromImageId, null);
          assert.equal(stored!.referenceImage, null);
          assert.equal(stored!.referenceImages?.length ?? 0, 0);
          assert.equal(stored!.model, "@cf/black-forest-labs/flux-1-schnell");
          assert.equal((stored!.submittedPrompt.match(/one strawberry/g) ?? []).length, 1);
          if (scene === isolatedFruit) {
            assert.match(stored!.submittedPrompt, /the only subject, on a white background/);
            assert.doesNotMatch(stored!.submittedPrompt, /baby|child|people|person|harvest|picking|orchard|garden/i);
          } else assert.match(stored!.submittedPrompt, /One baby holding one strawberry/);
          context.diagnostic("Fruit contrast final prompt (" + style + "): " + stored!.submittedPrompt);
        }
        assert.equal(applyImageStyle(stored!.submittedPrompt, style), stored!.submittedPrompt);
        const prefix = applyImageStyle("", style);
        if (prefix) assert.equal(stored!.submittedPrompt.split(prefix).length - 1, 1);
        await service.runOnce();
        assert.equal(providerPrompts.length, before + 1);
        assert.equal(providerPrompts.at(-1), stored!.submittedPrompt);
        if (![santaOriginal, fruitOriginal, fruitControl, centeredFruit, isolatedFruit, babyFruit].includes(scene)) assert.match(providerPrompts.at(-1)!, markers[style]);
        const completed = await GenerationModel.findById(job.id);
        assert.equal(completed!.status, "succeeded");
        const image = await ImageModel.findOne({ generationId: job.id });
        assert.ok(image);
        assert.equal(image.width * 3, image.height * 4);
        const detail = await originalFetch(base + "/api/v1/generations/" + job.id, { headers: { Cookie: cookie } });
        const dto = (await detail.json()).data;
        assert.equal(dto.style, style);
        assert.equal(dto.prompt, scene);
        assert.equal(dto.status, "succeeded");
        assert.equal(dto.imageId, String(image._id));
        const imageDetail = await originalFetch(base + "/api/v1/images/" + image._id, { headers: { Cookie: cookie } });
        assert.equal(imageDetail.status, 200);
        const imageDto = (await imageDetail.json()).data;
        assert.equal(imageDto.id, String(image._id));
        assert.equal(imageDto.generationId, job.id);
        assert.equal(imageDto.contentUrl, "/api/v1/images/" + image._id + "/content");
        const content = await originalFetch(base + imageDto.contentUrl, { headers: { Cookie: cookie } });
        assert.equal(content.status, 200);
        assert.deepEqual(Buffer.from(await content.arrayBuffer()), objects.get(image.storage.key));
      });
    }
    assert.equal(new Set((await GenerationModel.find()).map(job => String(job.threadId))).size, cases.length);
  } finally {
    globalThis.fetch = originalFetch;
    if (storageDescriptor) Object.defineProperty(globalThis, "sessionStorage", storageDescriptor);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
    if (server) await new Promise<void>(done => server!.close(() => done()));
    await mongoose.disconnect();
    await repl.stop();
    assert.equal(dirname(resolve(checkpointDir)), resolve(tmpdir()));
    assert.ok(basename(checkpointDir).startsWith("flux-themed-styles-"));
    await rm(checkpointDir, { recursive: true, force: true });
  }
});
