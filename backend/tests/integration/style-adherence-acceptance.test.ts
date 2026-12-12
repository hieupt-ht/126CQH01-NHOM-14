import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import mongoose from "mongoose";
import sharp from "sharp";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { createDeclaredIndexes, DailyUsageModel, GenerationModel, ImageModel, UserModel } from "../../src/models/index.js";
import { PromptTermTranslationError } from "../../src/providers/prompt-terms.js";
import { GenerationService } from "../../src/modules/generations/service.js";
import { applyImageStyle, type Presentation } from "../../src/modules/generations/presentation.js";
import { normalizeReferenceImage } from "../../src/modules/generations/reference-image.js";
import { CloudflareProvider } from "../../src/providers/cloudflare.js";
import { CloudflarePromptTranslator } from "../../src/providers/prompt-translation.js";
import { digest, StorageRegistry, type ImageStorage } from "../../src/storage/storage.js";

type AcceptanceCase = {
  id: number; style: Presentation["style"]; original: string; translated: string;
  tokenCount: number; mockTranslation: (tokens: string[]) => string;
  required: RegExp[]; forbidden?: RegExp;
};
// Exact owner-provided cases. All English translations and image bytes below
// are explicit fixtures, not evidence of live M2M100 or FLUX quality.
const cases: AcceptanceCase[] = [
  { id: 1, style: "none", original: "Tạo cho tôi một trái dâu.",
    translated: "An image of one strawberry.", tokenCount: 1, mockTranslation: t => `Created by ${t[0]}`,
    required: [/one strawberry/], forbidden: /baby|person|people|bride|horse/i },
  { id: 2, style: "none", original: "Một con rùa cạn có mai nâu đang bò trên phiến đá cạnh hồ.",
    translated: "A land turtle with a brown shell crawling on a rock slab beside a lake.", tokenCount: 1,
    mockTranslation: t => `A land ${t[0]} with a brown shell crawling on a rock slab beside a lake.`,
    required: [/land turtle/, /brown shell/, /crawling.*rock.*lake/], forbidden: /reindeer/i },
  { id: 3, style: "spring", original: "Ảnh cận cảnh một quả dâu tây chín đỏ duy nhất ở giữa khung hình, vài cánh hoa xuân mờ phía sau.",
    translated: "A close-up of exactly one ripe red strawberry centered in the frame, a few blurred spring petals behind it.", tokenCount: 2,
    mockTranslation: t => `A close-up of exactly ${t[0]} ${t[1]}, a few blurred spring petals behind it.`,
    required: [/close-up of exactly one ripe red strawberry centered in the frame/, /blurred spring petals behind/], forbidden: /baby|people|person|picking|harvest/i },
  { id: 4, style: "spring", original: "Ông già Noel cưỡi trên lưng một con tuần lộc có gạc phân nhánh, bay giữa trời cùng đàn tuần lộc. Ông thả các hộp quà xuống thung lũng hoa xuân bên dưới. Góc nhìn rộng.",
    translated: "Santa Claus riding on the back of one reindeer whose head has branching antlers, flying in the open sky together with a herd of reindeer. he has released gift boxes from his hands; the separate gift boxes are falling freely downward through open air into the spring flower valley below. wide view.", tokenCount: 5,
    mockTranslation: t => `${t[0]} ${t[1]}, ${t[2]}. ${t[3]} into the spring flower valley below. ${t[4]}.`,
    required: [/Santa Claus riding on the back of one reindeer whose head has branching antlers/, /flying in the open sky together with a herd of reindeer/, /released gift boxes from his hands/, /falling freely downward through open air/, /wide view/], forbidden: /turtle|tortoise|sleigh|branched grille|Santa Claus has branching antlers/i },
  { id: 5, style: "tet", original: "Góc rộng của một ngôi nhà nhỏ bên lối đi. Thấy toàn bộ ngôi nhà và lối đi. Một chậu mai vàng cạnh cửa, sân vắng người.",
    translated: "a distant wide establishing shot of one small house beside a footpath. the entire house and footpath are visible inside the frame, with space around the full outline of the house. one potted yellow-flowering apricot plant beside the door, a yard without people.", tokenCount: 6,
    mockTranslation: t => `${t[0]} of ${t[1]} ${t[2]}. ${t[3]}. ${t[4]}, ${t[5]}.`,
    required: [/wide establishing shot.*small house beside a footpath/, /entire house and footpath are visible inside the frame, with space around the full outline/, /one potted yellow-flowering apricot plant beside the door/, /without people/], forbidden: /family gathering|family portrait|golden pot|wide corner|on the sidewalk/i },
  { id: 6, style: "winter", original: "Một chiếc xe đạp đỏ dựng cạnh hàng rào gỗ phủ tuyết. Toàn bộ chiếc xe nằm trong khung hình.",
    translated: "One red bicycle parked beside a snow-covered wooden fence. The entire bicycle is within the frame.", tokenCount: 0,
    mockTranslation: () => cases[5].translated,
    required: [/One red bicycle/, /snow-covered wooden fence/, /entire bicycle is within the frame/] },
  { id: 7, style: "christmas", original: "Cận cảnh một hộp quà xanh dương có nơ bạc nằm dưới cây thông Giáng sinh. Hộp quà là chủ thể chính.",
    translated: "a close-up of one blue gift box with a silver ribbon bow beneath a Christmas tree. The gift box is the main subject.", tokenCount: 2,
    mockTranslation: t => `${t[0]} with a ${t[1]} beneath a Christmas tree. The gift box is the main subject.`,
    required: [/close-up of one blue gift box with a silver ribbon bow beneath a Christmas tree/, /gift box is the main subject/], forbidden: /silver pins/i },
  { id: 8, style: "summer", original: "Một con mèo đen ngủ dưới bóng ghế gỗ ngoài sân. Nắng hè chiếu lên nền gạch phía sau.",
    translated: "One black cat sleeping in the shade beneath a wooden chair in the courtyard. Summer sunlight falls on the tiled ground behind it.", tokenCount: 0,
    mockTranslation: () => cases[7].translated,
    required: [/One black cat sleeping.*beneath a wooden chair/, /sunlight.*tiled ground behind/], forbidden: /baby|people|person/i },
  { id: 9, style: "autumn", original: "Hai quả táo trên bàn gỗ. Táo xanh ở bên trái khung hình, táo đỏ ở bên phải. Lá thu mờ ở hậu cảnh.",
    translated: "two apples on a wooden table. the green apple on the left of the frame, the red apple on the right. blurred autumn leaves in the background.", tokenCount: 4,
    mockTranslation: t => `${t[0]} on a wooden table. ${t[1]}, ${t[2]}. ${t[3]}.`,
    required: [/two apples on a wooden table/, /green apple on the left.*red apple on the right/, /blurred autumn leaves in the background/], forbidden: /green apples|red apples|three apples|blade/i },
  { id: 10, style: "fairytale", original: "Một chiếc chìa khóa đồng nằm trên trang sách mở. Ánh sáng kỳ ảo dịu chiếu lên chìa khóa.",
    translated: "one copper key lying on the page of an open book. soft magical light shines on the key.", tokenCount: 2,
    mockTranslation: t => `${t[0]} lying on the page of an open book. ${t[1]} shines on the key.`,
    required: [/one copper key lying on the page of an open book/, /soft magical light shines on the key/], forbidden: /virtual light|two keys|three keys/i },
  { id: 11, style: "space", original: "Một phi hành gia đứng trên bề mặt đá, quay lưng về phía máy ảnh, nhìn lên một hành tinh có vành đai.",
    translated: "One astronaut standing on a rocky surface, back to the camera, looking up at a ringed planet.", tokenCount: 0,
    mockTranslation: () => cases[10].translated,
    required: [/One astronaut standing on a rocky surface/, /back to the camera/, /looking up at a ringed planet/] },
  { id: 12, style: "spring", original: "Giữ nguyên quả dâu tây và góc chụp cận cảnh, chỉ đổi hậu cảnh thành xanh nhạt.",
    translated: "Keep the strawberry and the close-up camera angle unchanged; only change the background to light blue.", tokenCount: 1,
    mockTranslation: t => `Keep the ${t[0]} and the close-up camera angle unchanged; only change the background to light blue.`,
    required: [/Keep the strawberry and the close-up camera angle unchanged/, /only change the background to light blue/], forbidden: /baby|people|person|picking|harvest/i },
];

test("twelve owner acceptance cases preserve prompt semantics and reference provenance with simulated providers", { timeout: 180_000 }, async t => {
  const repl = await MongoMemoryReplSet.create({ binary: { version: "8.2.6" }, replSet: { count: 1 } });
  const checkpointDir = await mkdtemp(join(tmpdir(), "flux-style-acceptance-"));
  try {
    await mongoose.connect(repl.getUri("flux_style_acceptance_test"));
    await createDeclaredIndexes();
    const user = await UserModel.create({ displayName: "Acceptance fixture", email: "acceptance@example.test", passwordHash: "unused-fixture-hash" });
    const objects = new Map<string, Buffer>();
    const storage: ImageStorage = {
      async put(key, bytes) { objects.set(key, Buffer.from(bytes)); return { provider: "test", accountAlias: "acceptance", key, deliveryMode: "private" }; },
      async openRead(object) { return Readable.from([objects.get(object.key)!]); },
      async delete() { throw new Error("Unexpected deletion"); },
    };
    const registry = new StorageRegistry(new Map([["test:acceptance", storage]]));
    let fixture: AcceptanceCase;
    let translationCalls = 0;
    let omitTerm: number | null = null;
    const translator = new CloudflarePromptTranslator("test", "test", async (_url, options) => {
      translationCalls++;
      const masked = JSON.parse(String(options?.body)).messages[1].content;
      const tokens = masked.match(/FLUXTERM[A-F0-9]{8}X\d+END/g) ?? [];
      assert.equal(tokens.length, fixture.tokenCount);
      const output = fixture.mockTranslation(tokens);
      return new Response(JSON.stringify({ result: { response: omitTerm === null ? output : output.replace(tokens[omitTerm], "") } }));
    });
    const dispatches: { prompt: string; references: string[]; model: string }[] = [];
    const outputs = new Map<number, Buffer>();
    const provider = new CloudflareProvider("test", "test", async (url, options) => {
      let prompt: string;
      const references: string[] = [];
      const model = String(url).split("/ai/run/")[1];
      if (options?.body instanceof FormData) {
        prompt = String(options.body.get("prompt"));
        for (const [key, value] of options.body.entries()) {
          if (key === "prompt") continue;
          assert.equal(key, "input_image_0");
          assert.ok(value instanceof Blob);
          references.push(digest(Buffer.from(await value.arrayBuffer())));
        }
      } else {
        const payload = JSON.parse(String(options?.body));
        assert.deepEqual(Object.keys(payload).sort(), ["prompt", "steps"]);
        assert.equal(payload.steps, 4);
        prompt = payload.prompt;
      }
      dispatches.push({ prompt, references, model });
      // Distinct synthetic colors catch accidentally choosing case11's image
      // rather than case03's image during case12. These are not real QA results.
      const bytes = await sharp({ create: { width: 64, height: 48, channels: 3,
        background: { r: fixture.id * 17, g: 55, b: 99 } } }).png().toBuffer();
      outputs.set(fixture.id, bytes);
      return new Response(JSON.stringify({ success: true, result: { image: bytes.toString("base64") } }));
    });
    const service = new GenerationService(provider, storage,
      { userLimit: 20, appLimit: 20, cooldownMs: 0, checkpointDir }, registry, true, translator, true);
    const jobs = new Map<number, Awaited<ReturnType<typeof GenerationModel.findById>>>();
    const newThreads = new Set<string>();
    for (fixture of cases) {
      await t.test(String(fixture.id).padStart(2, "0") + " " + fixture.style, async () => {
        const previous = jobs.get(3);
        const threadId = fixture.id === 12 ? previous!.threadId : null;
        const job = await service.accept(user._id, `acceptance-case-key-${fixture.id}`,
          fixture.original, { style: fixture.style, aspectRatio: "auto" }, undefined, undefined, threadId);
        assert.ok(job);
        assert.equal(job.originalPrompt, fixture.original);
        assert.equal(job.settings.style, fixture.style);
        assert.equal(job.submittedPrompt, applyImageStyle(fixture.translated, fixture.style));
        assert.equal(applyImageStyle(job.submittedPrompt, fixture.style), job.submittedPrompt);
        for (const required of fixture.required) assert.match(job.submittedPrompt, required);
        if (fixture.forbidden) assert.doesNotMatch(job.submittedPrompt, fixture.forbidden);
        if (fixture.id < 12) {
          assert.equal(job.continuedFromImageId, null);
          assert.equal(job.referenceImage, null);
          assert.equal(job.referenceImages?.length ?? 0, 0);
          assert.ok(!newThreads.has(String(job.threadId)));
          newThreads.add(String(job.threadId));
        } else {
          assert.equal(String(job.threadId), String(previous!.threadId));
          assert.equal(String(job.continuedFromImageId), String(previous!.imageId));
          assert.notEqual(String(job.continuedFromImageId), String(jobs.get(11)!.imageId));
        }
        await service.runOnce();
        const finished = await GenerationModel.findById(job._id);
        assert.equal(finished!.status, "succeeded");
        jobs.set(fixture.id, finished);
        const dispatched = dispatches.at(-1)!;
        assert.equal(dispatched.prompt, job.submittedPrompt);
        assert.equal(dispatched.model, job.model);
        if (fixture.id < 12) {
          assert.deepEqual(dispatched.references, []);
          assert.match(dispatched.model, /flux-1-schnell$/);
        } else {
          assert.match(dispatched.model, /flux-2-klein-4b$/);
          const normalized = await normalizeReferenceImage(outputs.get(3)!, "image/png", digest(outputs.get(3)!));
          assert.deepEqual(dispatched.references, [digest(normalized.bytes)]);
        }
        const image = await ImageModel.findById(finished!.imageId);
        assert.equal(String(image!.generationId), String(job._id));
        assert.equal(digest(objects.get(image!.storage.key)!), image!.integrity.sha256);
        t.diagnostic(JSON.stringify({ case: fixture.id, original: fixture.original, translated: fixture.translated,
          submittedPrompt: dispatched.prompt, style: fixture.style, model: dispatched.model, references: dispatched.references.length }));
      });
    }
    assert.equal(translationCalls, 12);
    assert.equal(dispatches.length, 12);
    assert.equal(newThreads.size, 11);
    fixture = cases[4];
    const usageBefore = await DailyUsageModel.find().sort({ _id: 1 }).lean();
    for (const missing of [0, 3, 4]) {
      omitTerm = missing;
      await t.test(`Tet missing protected code ${missing} rejects before job, quota and inference`, async () => {
        await assert.rejects(service.accept(user._id, `missing-tet-code-key-${missing}`, fixture.original,
          { style: "tet", aspectRatio: "auto" }), error => {
          assert.ok(error instanceof PromptTermTranslationError);
          assert.deepEqual(error.diagnostics.missingTermIndexes, [missing]);
          return true;
        });
        assert.equal(await GenerationModel.countDocuments(), 12);
        assert.deepEqual(await DailyUsageModel.find().sort({ _id: 1 }).lean(), usageBefore);
        assert.equal(dispatches.length, 12);
      });
    }
    assert.equal(translationCalls, 15);
  } finally {
    await mongoose.disconnect();
    await repl.stop();
    assert.equal(dirname(resolve(checkpointDir)), resolve(tmpdir()));
    assert.ok(basename(checkpointDir).startsWith("flux-style-acceptance-"));
    await rm(checkpointDir, { recursive: true, force: true });
  }
});
