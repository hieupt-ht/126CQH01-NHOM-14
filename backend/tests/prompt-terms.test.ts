import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { CloudflarePromptTranslator } from "../src/providers/prompt-translation.js";
import { protectPromptTerms, PromptTermTranslationError } from "../src/providers/prompt-terms.js";
import { AppError } from "../src/errors/app-error.js";

const source = "tạo giúp tôi một cậu bé đang cưỡi trên con trâu Việt Nam và thổi sáo trên 1 cánh đồng lúa chín";
const tokens = (text: string) => text.match(/FLUXTERM[A-F0-9]{8}X\d+END/g) ?? [];

test("released gift boxes describe free fall while an explicit rope qualification remains lowering", () => {
  const released = protectPromptTerms("Ông thả các hộp quà xuống thung lũng.");
  assert.match(released.restore(released.text), /released gift boxes from his hands; the separate gift boxes are falling freely downward through open air/);
  const tethered = protectPromptTerms("Ông thả các hộp quà xuống bằng dây.");
  assert.equal(tokens(tethered.text).length, 1);
  assert.equal(tethered.restore(tethered.text), "he is lowering the gift boxes on ropes.");
});

test("observed Tet translation restores framing and flower location; injected missing codes fail closed with exact indexes", async () => {
  const fixture = JSON.parse(await readFile(new URL("./fixtures/tet-translation-observed.json", import.meta.url), "utf8"));
  for (const missing of [null, 0, 3, 4] as const) {
    let calls = 0;
    const translator = new CloudflarePromptTranslator("test", "test", async (_url, options) => {
      calls++;
      const masked = JSON.parse(String(options?.body)).messages[1].content;
      const parts = tokens(masked);
      assert.equal(parts.length, 6);
      const replay = (text: string) => text.replace(/FLUXTERMABCDEF12X(\d+)END/g, (_whole, index) => parts[Number(index)]);
      assert.equal(masked, replay(fixture.masked));
      // Only the nonce changes. Omission is an explicitly injected fault, not
      // a claim that we recovered the unavailable historical failed response.
      let output = replay(fixture.rawTranslated);
      if (missing !== null) output = output.replace(parts[missing], "");
      return new Response(JSON.stringify({ result: { response: output } }));
    });
    // Replay the recorded token order unchanged; current glossary wording is
    // deliberately more explicit than the historical restored snapshot.
    const expected = fixture.restored.replace("a wide view", "a distant wide establishing shot")
      .replace("the entire house and footpath are visible", "the entire house and footpath are visible inside the frame, with space around the full outline of the house")
      .replace("an empty courtyard without people", "a yard without people")
      .replace("one pot of yellow apricot blossoms beside the door", "one potted yellow-flowering apricot plant beside the door");
    if (missing === null) assert.equal(await translator.translateVietnameseToEnglish(fixture.original), expected);
    else await assert.rejects(translator.translateVietnameseToEnglish(fixture.original), error => {
      assert.ok(error instanceof PromptTermTranslationError);
      assert.equal(error.code, "PROMPT_TRANSLATION_INCOMPLETE");
      assert.deepEqual(error.diagnostics, { missingTermIndexes: [missing], duplicatedTermIndexes: [], unexpectedTokenCount: 0, unresolvedMarker: false });
      return true;
    });
    assert.equal(calls, 1, "never retry a rejected translation");
  }
  const protectedPrompt = protectPromptTerms(fixture.original);
  const parts = tokens(protectedPrompt.text);
  assert.throws(() => protectedPrompt.restore(protectedPrompt.text + " " + parts[4]), error => {
    assert.ok(error instanceof PromptTermTranslationError);
    assert.deepEqual(error.diagnostics.duplicatedTermIndexes, [4]);
    return true;
  });
});

test("live QA visual phrases protect color, material, count and framing without interpreting ambiguous words", () => {
  for (const [source, expected] of [
    ["nơ bạc", "silver ribbon bow"],
    ["chậu mai vàng", "a pot of yellow apricot blossoms"],
    ["một chậu mai vàng", "one pot of yellow apricot blossoms"],
    ["một chậu mai vàng cạnh cửa", "one potted yellow-flowering apricot plant beside the door"],
    ["thấy toàn bộ ngôi nhà và lối đi", "the entire house and footpath are visible inside the frame, with space around the full outline of the house"],
    ["sân vắng người", "a yard without people"],
    ["gạc phân nhánh", "branching antlers"],
    ["góc nhìn rộng", "wide view"],
    ["cưỡi trên lưng một con tuần lộc có gạc phân nhánh", "riding on the back of one reindeer whose head has branching antlers"],
    ["cưỡi trên lưng một con tuần lộc", "riding on the back of one reindeer"],
    ["hai quả táo", "two apples"],
    ["táo xanh ở bên trái khung hình", "the green apple on the left of the frame"],
    ["táo đỏ ở bên phải", "the red apple on the right"],
    ["lá thu mờ ở hậu cảnh", "blurred autumn leaves in the background"],
    ["một chiếc chìa khóa đồng", "one copper key"],
    ["ánh sáng kỳ ảo dịu", "soft magical light"],
  ]) {
    for (const variant of [source, source.toLocaleUpperCase("vi").normalize("NFD")]) {
      const guarded = protectPromptTerms(variant);
      assert.equal(tokens(guarded.text).length, 1);
      assert.equal(guarded.restore(guarded.text), expected);
      assert.throws(() => guarded.restore("Translation silently dropped the detail."),
        (error: unknown) => error instanceof AppError && error.code === "PROMPT_TRANSLATION_INCOMPLETE");
      assert.throws(() => guarded.restore(guarded.text + " " + guarded.text),
        (error: unknown) => error instanceof AppError && error.code === "PROMPT_TRANSLATION_INCOMPLETE");
    }
  }
  for (const unrelated of ["Chiếc nơ bị bạc màu.", "Ngày mai mua chậu vàng.",
    "Gạc y tế trên bàn.", "Một đồng hồ màu xanh.", "Ba quả táo xanh ở phía trái."]) {
    assert.equal(protectPromptTerms(unrelated).text, unrelated);
  }
  const negated = protectPromptTerms("Không có nơ bạc trên hộp quà.");
  assert.equal(negated.restore(negated.text), "without silver ribbon bow trên hộp quà.");
});

test("one strawberry and explicit ripe red strawberry preserve fruit and quantity, while bride remains distinct", async () => {
  for (const [original, expected] of [
    ["tạo cho tôi một trái dâu", "An image of one strawberry."],
    ["một quả dâu tây chín đỏ", "An image of one ripe red strawberry."],
    ["một trái dâu tằm", "An image of one mulberry."],
    ["MỘT QUẢ DÂU TÂY CHÍN ĐỎ".normalize("NFD"), "An image of one ripe red strawberry."],
  ]) {
    let calls = 0;
    const translator = new CloudflarePromptTranslator("test", "test", async (_url, options) => {
      calls++;
      const parts = tokens(JSON.parse(String(options?.body)).messages[1].content);
      assert.equal(parts.length, 1, "protect quantity and fruit together");
      return new Response(JSON.stringify({ result: { response: `An image of ${parts[0]}.` } }));
    });
    assert.equal(await translator.translateVietnameseToEnglish(original), expected);
    assert.equal(calls, 1);
    const guarded = protectPromptTerms(original);
    assert.throws(() => guarded.restore("Give me a bride."),
      (error: unknown) => error instanceof AppError && error.code === "PROMPT_TRANSLATION_INCOMPLETE");
  }
  const bride = "Một cô dâu trong lễ cưới.";
  assert.equal(protectPromptTerms(bride).text, bride);
});

test("a complete fruit description remains the subject even when M2M100 makes it the creator", async () => {
  for (const [original, expected] of [
    ["tạo cho tôi một trái dâu", "An image of one strawberry."],
    ["một quả dâu tây chín đỏ ở giữa khung hình", "An image of one ripe red strawberry centered in the frame."],
    ["Vẽ giúp tôi một trái dâu tằm.", "An image of one mulberry."],
  ]) {
    let calls = 0;
    const translator = new CloudflarePromptTranslator("test", "test", async (_url, options) => {
      calls++;
      const parts = tokens(JSON.parse(String(options?.body)).messages[1].content);
      return new Response(JSON.stringify({ result: { response: `Created by ${parts.join(" ")}` } }));
    });
    assert.equal(await translator.translateVietnameseToEnglish(original), expected);
    assert.equal(calls, 1);
  }
  // The correction must not erase extra subjects, actions, quantities or text.
  for (const original of [
    "Một trái dâu cạnh hai quả táo.", "Một trái dâu đang lăn xuống bàn.",
    "Không có một trái dâu.", 'Một bảng ghi chữ "một trái dâu".',
    "Hai trái dâu.", "Một trái dâu màu xanh.", "Một trái dâu không ở giữa khung hình.",
  ]) {
    const guarded = protectPromptTerms(original);
    const restored = guarded.restore(guarded.text);
    assert.doesNotMatch(restored, /^An image of /);
    assert.equal(guarded.restore("Mock translation: " + guarded.text), "Mock translation: " + restored);
  }
});

test("fruit alone on white and baby holding fruit stay distinct through translation and normalization", async () => {
  for (const [original, translated, expected] of [
    ["một quả dâu tây duy nhất trên nền trắng", "Exactly TOKEN, the only subject, on a white background.", "Exactly one strawberry, the only subject, on a white background."],
    ["một em bé cầm một quả dâu tây", "One baby holding TOKEN.", "One baby holding one strawberry."],
  ]) {
    let calls = 0;
    const translator = new CloudflarePromptTranslator("test", "test", async (_url, options) => {
      calls++;
      const masked = JSON.parse(String(options?.body)).messages[1].content;
      const parts = tokens(masked);
      assert.equal(parts.length, 1);
      if (original.includes("em bé")) assert.match(masked, /một em bé cầm/);
      else assert.match(masked, /duy nhất trên nền trắng/);
      return new Response(JSON.stringify({ result: { response: translated.replace("TOKEN", parts[0]) } }));
    });
    // M2M100 is simulated; this verifies that restoring fruit terms does not
    // strip the baby's presence/action or the sole-subject/background constraint.
    assert.equal(await translator.translateVietnameseToEnglish(original), expected);
    assert.equal(calls, 1);
  }
});

test("Santa riding reindeer in midair and dropping gifts keeps all meaning units", async () => {
  const original = "tạo cho tôi ảnh ông già noel đang cưỡi bầy tuần lộc bay giữa trời rồi phát quà rơi xuống";
  let calls = 0;
  const translator = new CloudflarePromptTranslator("account", "token", async (_url, init) => {
    calls++;
    const masked = JSON.parse(String(init?.body)).messages[1].content;
    const parts = tokens(masked);
    assert.equal(parts.length, 4);
    assert.doesNotMatch(masked, /noel|tuần lộc|bay giữa trời|phát quà/iu);
    return new Response(JSON.stringify({ result: {
      response: `An image of ${parts[0]} ${parts[1]}, ${parts[2]}, ${parts[3]}.`,
    } }));
  });
  const result = await translator.translateVietnameseToEnglish(original);
  assert.equal(result, "An image of Santa Claus riding a herd of reindeer, flying in the open sky, dropping gifts downward.");
  assert.doesNotMatch(result, /turtle|sleigh|FLUXTERM/i);
  assert.equal(calls, 1);
  const protectedPrompt = protectPromptTerms(original);
  assert.throws(() => protectedPrompt.restore("Santa Claus riding a turtle."),
    (error: unknown) => error instanceof AppError && error.code === "PROMPT_TRANSLATION_INCOMPLETE");
});

test("turtles remain turtles and do not turn into reindeer", async () => {
  const translator = new CloudflarePromptTranslator("account", "token", async (_url, init) => {
    const parts = tokens(JSON.parse(String(init?.body)).messages[1].content);
    assert.equal(parts.length, 1);
    return new Response(JSON.stringify({ result: { response: `A ${parts[0]} swimming.` } }));
  });
  assert.equal(await translator.translateVietnameseToEnglish("Một con rùa đang bơi."), "A turtle swimming.");
  const mixed = protectPromptTerms("con rùa cạnh một con tuần lộc");
  assert.equal(mixed.restore(mixed.text), "turtle cạnh một reindeer");
});

test("the translator receives protected meaning units and exactly one translation request", async () => {
  let calls = 0;
  const translator = new CloudflarePromptTranslator("account", "token", async (url, init) => {
    calls++; assert.match(String(url), /llama-3\.3-70b-instruct-fp8-fast$/);
    const body = JSON.parse(String(init?.body));
    assert.equal(body.messages[0].role, "system");
    const parts = tokens(body.messages[1].content); assert.equal(parts.length, 3);
    assert.doesNotMatch(body.messages[1].content, /con trâu|thổi sáo|lúa chín/);
    return new Response(JSON.stringify({ success: true, result: {
      response: `A boy is ${parts[0]} in Vietnam while ${parts[1]} in one ${parts[2]}.`,
    } }));
  });
  const translated = await translator.translateVietnameseToEnglish(source);
  assert.equal(translated, "A boy is riding a water buffalo in Vietnam while playing a flute in one field of ripe rice.");
  assert.doesNotMatch(translated, /FLUXTERM|beetle|blasting/);
  assert.equal(calls, 1);
});

test("glossary handles standalone subjects, multiple clauses, negation, night and mixed text", () => {
  for (const text of [
    "Một con trâu, không có người.",
    "Cô gái giữa những cánh bướm phát sáng tím hồng, nền đêm, anime portrait.",
    "Không thêm xe máy. Một cậu bé cưỡi trâu và thổi sáo.",
    "Một con trâu, một con trâu khác và một con trâu ở xa.",
    source.normalize("NFD"),
  ]) {
    const protectedPrompt = protectPromptTerms(text);
    const restored = protectedPrompt.restore(protectedPrompt.text);
    assert.doesNotMatch(restored, /FLUXTERM/);
    if (text.normalize("NFC").includes("trâu")) assert.match(restored, /water buffalo/);
    if (text.includes("không có")) assert.match(restored, /without/);
    if (text.includes("nền đêm")) assert.match(restored, /nighttime background/);
  }
  const unrelated = "Một con sáo đậu trên cành cây, nền trời trong xanh.";
  assert.equal(protectPromptTerms(unrelated).text, unrelated, "do not interpret every sáo as an instrument");
  assert.equal(protectPromptTerms("A buffalo-shaped toy").text, "A buffalo-shaped toy");
});

test("missing, duplicated, corrupted or invented protected tokens fail before image inference", async () => {
  for (const fault of ["omit", "duplicate", "unknown", "corrupt"]) {
    let calls = 0;
    const translator = new CloudflarePromptTranslator("account", "token", async (_url, init) => {
      calls++;
      const parts = tokens(JSON.parse(String(init?.body)).messages[1].content);
      const output = fault === "omit" ? "A boy riding a beetle and blasting."
        : fault === "duplicate" ? [...parts, parts[0]].join(" ")
        : fault === "unknown" ? [...parts, parts[0].replace("X0END", "X999END")].join(" ")
        : parts.join(" ").replace("FLUXTERM", "FLUXBROKEN");
      return new Response(JSON.stringify({ result: { response: output } }));
    });
    await assert.rejects(translator.translateVietnameseToEnglish(source),
      (error: unknown) => error instanceof AppError && error.code === "PROMPT_TRANSLATION_INCOMPLETE" && error.statusCode === 422);
    assert.equal(calls, 1);
  }
});

test("term locking is bounded and never matches inside unrelated Vietnamese words", () => {
  assert.equal(protectPromptTerms("Con trầu bà bên cửa sổ").text, "Con trầu bà bên cửa sổ");
  assert.throws(() => protectPromptTerms("con trâu, ".repeat(65)),
    (error: unknown) => error instanceof AppError && error.code === "INVALID_PROMPT");
});

test("cyclo subject and pedaling action survive translation without inventing a passenger", async () => {
  for (const phrase of ["đạp xích lô", "đạp xe xích lô", "đạp xích-lô", "ĐẠP XÍCH LÔ".normalize("NFD")]) {
    const original = `giúp tôi tạo 1 bức ảnh về 1 con khỉ đang ${phrase}`;
    let calls = 0;
    const translator = new CloudflarePromptTranslator("account", "token", async (_url, init) => {
      calls++;
      const masked = JSON.parse(String(init?.body)).messages[1].content;
      const parts = tokens(masked);
      assert.equal(parts.length, 1, "longest action+vehicle phrase must be protected as one unit");
      assert.doesNotMatch(masked, /xích[ -]lô/iu);
      return new Response(JSON.stringify({ success: true, result: { response: `One monkey is ${parts[0]}.` } }));
    });
    const translated = await translator.translateVietnameseToEnglish(original);
    assert.match(translated, /^One monkey is pedaling a Vietnamese cyclo/);
    assert.match(translated, /three-wheeled pedal rickshaw/);
    assert.match(translated, /passenger seat in front/);
    assert.match(translated, /pedaling position behind/);
    assert.doesNotMatch(translated, /walking on a chain|carrying a passenger|FLUXTERM/i);
    assert.equal(calls, 1);
  }
});

test("standalone cyclos and separate chains stay distinct", () => {
  const original = "Một chiếc xích lô đứng cạnh một sợi dây xích.";
  const guarded = protectPromptTerms(original);
  assert.equal(tokens(guarded.text).length, 1);
  assert.match(guarded.text, /sợi dây xích/);
  const restored = guarded.restore(guarded.text);
  assert.match(restored, /Vietnamese cyclo/);
  assert.match(restored, /sợi dây xích/);
  assert.doesNotMatch(restored, /pedaling a/);
  assert.equal(protectPromptTerms("Một con khỉ đi trên dây xích.").text, "Một con khỉ đi trên dây xích.");
});
