import { randomUUID } from "node:crypto";
import { AppError } from "../errors/app-error.js";

export const PROMPT_TERM_REVISION = "visual-terms-v13";
const CYCLO = "Vietnamese cyclo (a three-wheeled pedal rickshaw with a passenger seat in front and the pedaling position behind)";
// A bounded terminology glossary, not a template for any complete user prompt.
// Longest phrases win; e.g. "sáo" alone is ambiguous (bird/instrument) and is not mapped.
const glossary: Record<string, string> = {
  // Visual meaning units observed to drift in live QA. Protect phrases rather
  // than ambiguous words such as bạc (silver/faded), mai (flower/tomorrow),
  // gạc (antler/gauze) or đồng (copper/field). No complete prompt substitution.
  "nơ bạc": "silver ribbon bow",
  "một chậu mai vàng": "one pot of yellow apricot blossoms",
  "một chậu mai vàng cạnh cửa": "one potted yellow-flowering apricot plant beside the door",
  "chậu mai vàng": "a pot of yellow apricot blossoms",
  "gạc phân nhánh": "branching antlers",
  // M2M100 attached "has branching antlers" to Santa in the live retest.
  // Lock the explicit relative clause together with its animal and action.
  "cưỡi trên lưng một con tuần lộc có gạc phân nhánh": "riding on the back of one reindeer whose head has branching antlers",
  "cưỡi trên lưng một con tuần lộc": "riding on the back of one reindeer",
  "góc nhìn rộng": "wide view", "góc rộng": "a distant wide establishing shot",
  "một ngôi nhà nhỏ": "one small house",
  "bên lối đi": "beside a footpath",
  "toàn bộ ngôi nhà và lối đi": "the entire house and footpath",
  "thấy toàn bộ ngôi nhà và lối đi": "the entire house and footpath are visible inside the frame, with space around the full outline of the house",
  // "Sân" does not imply an enclosed courtyard or a camera inside one.
  "sân vắng người": "a yard without people",
  "cận cảnh một hộp quà xanh dương": "a close-up of one blue gift box",
  "hai quả táo": "two apples",
  // Keep these spatial references singular; do not map every táo xanh/đỏ,
  // which may legitimately be plural in other user descriptions.
  "táo xanh ở bên trái khung hình": "the green apple on the left of the frame",
  "táo đỏ ở bên phải": "the red apple on the right",
  "lá thu mờ ở hậu cảnh": "blurred autumn leaves in the background",
  "một chiếc chìa khóa đồng": "one copper key",
  "ánh sáng kỳ ảo dịu": "soft magical light",
  // Keep the explicit fruit and quantity; standalone "dâu" can also mean bride.
  // "trái/quả dâu" means strawberry here (owner, 12/12/2026); "dâu tằm" stays mulberry.
  "một quả dâu tây chín đỏ": "one ripe red strawberry",
  "một trái dâu tây chín đỏ": "one ripe red strawberry",
  "một quả dâu tây": "one strawberry", "một trái dâu tây": "one strawberry",
  "một quả dâu tằm": "one mulberry", "một trái dâu tằm": "one mulberry",
  "một trái dâu": "one strawberry", "một quả dâu": "one strawberry",
  "trái dâu tây": "strawberry", "quả dâu tây": "strawberry",
  "trái dâu tằm": "mulberry", "quả dâu tằm": "mulberry",
  "trái dâu": "strawberry", "quả dâu": "strawberry",
  "dâu tây": "strawberry", "dâu tằm": "mulberry",
  "ở giữa khung hình": "centered in the frame",
  "ông già noel": "Santa Claus", "ông già nô-en": "Santa Claus",
  "cưỡi bầy tuần lộc": "riding a herd of reindeer",
  "cưỡi đàn tuần lộc": "riding a herd of reindeer",
  "bầy tuần lộc": "a herd of reindeer", "đàn tuần lộc": "a herd of reindeer",
  "con tuần lộc": "reindeer", "tuần lộc": "reindeer",
  "con rùa": "turtle", "rùa": "turtle",
  "bay giữa bầu trời": "flying in the open sky", "bay giữa trời": "flying in the open sky",
  "bay giữa trời cùng đàn tuần lộc": "flying in the open sky together with a herd of reindeer",
  // Describe the released state of an unqualified drop, rather than an
  // arrangement of suspended decorations. An explicit rope qualification wins.
  "ông thả các hộp quà xuống bằng dây": "he is lowering the gift boxes on ropes",
  "ông thả các hộp quà xuống": "he has released gift boxes from his hands; the separate gift boxes are falling freely downward through open air",
  "phát quà rơi xuống": "dropping gifts downward", "thả quà xuống": "dropping gifts downward",
  "đạp xe xích lô": "pedaling a " + CYCLO,
  "đạp xích lô": "pedaling a " + CYCLO,
  "đạp xích-lô": "pedaling a " + CYCLO,
  "xe xích lô": CYCLO, "xích lô": CYCLO, "xích-lô": CYCLO,
  "con trâu": "water buffalo", "trâu nước": "water buffalo", "trâu": "water buffalo",
  "cưỡi trên lưng con trâu": "riding a water buffalo", "cưỡi trên lưng trâu": "riding a water buffalo",
  "cưỡi trên con trâu": "riding a water buffalo", "cưỡi trâu": "riding a water buffalo",
  "thổi sáo": "playing a flute", "thổi cây sáo": "playing a flute",
  "cánh đồng lúa chín": "field of ripe rice", "đồng lúa chín": "ripe rice field",
  "cánh đồng lúa": "rice field", "đồng lúa": "rice field",
  "những cánh bướm phát sáng": "glowing butterflies", "cánh bướm phát sáng": "glowing butterflies",
  "bướm phát sáng": "glowing butterflies", "phát sáng": "glowing",
  "nền đêm": "nighttime background", "ban đêm": "at night",
  "tím hồng": "pink and purple", "hồng tím": "pink and purple",
  "không có": "without", "không thêm": "do not add", "đừng thêm": "do not add",
};
const patterns = Object.keys(glossary).sort((a, b) => b.length - a.length).join("|");
const scenePatterns = Object.keys(glossary).filter(term => !["không có", "không thêm", "đừng thêm"].includes(term)).join("|");

export type PromptTermDiagnostics = {
  missingTermIndexes: number[];
  duplicatedTermIndexes: number[];
  unexpectedTokenCount: number;
  unresolvedMarker: boolean;
};

export class PromptTermTranslationError extends AppError {
  // A definitive pre-acceptance rejection: the existing frontend clears the
  // pending key on 4xx so the user can edit the preserved prompt, rather than
  // becoming locked into retrying a translation that dropped a required term.
  constructor(readonly diagnostics: PromptTermDiagnostics) {
    super(422, "PROMPT_TRANSLATION_INCOMPLETE", "Bản dịch chưa giữ đủ chi tiết mô tả. Chưa tạo job hoặc trừ lượt; vui lòng diễn đạt lại rõ hơn.");
  }
}

function simpleFruitScene(masked: string, terms: string[], nonce: string): string | undefined {
  // Only a complete, understood noun phrase (optionally a generation request and
  // framing). Never discard an unrecognized clause, action, negation or caption.
  // M2M100 returned "Created by <berry>" for this shape: token presence alone
  // does not establish that the fruit is the requested subject rather than author.
  const token = `FLUXTERM${nonce}X(\\d+)END`;
  const match = masked.trim().match(new RegExp(
    `^(?:(?:hãy\\s+)?(?:tạo|vẽ)\\s+(?:cho|giúp)\\s+tôi\\s+(?:(?:hình\\s+)?ảnh\\s+)?)?${token}(?:[\\s,]+${token})?[.!?]?$`, "iu"));
  if (!match) return;
  const fruit = terms[Number(match[1])];
  const framing = match[2] === undefined ? undefined : terms[Number(match[2])];
  if (!/^one (?:berry|strawberry|mulberry|ripe red strawberry)$/.test(fruit) ||
      (framing !== undefined && framing !== "centered in the frame")) return;
  return `An image of ${fruit}${framing ? " " + framing : ""}.`;
}

export function protectPromptTerms(original: string) {
  const source = original.normalize("NFC");
  if (!new RegExp(`(?<![\\p{L}\\p{N}_])(${scenePatterns})(?![\\p{L}\\p{N}_])`, "iu").test(source))
    return { text: original, restore: (translated: string) => translated };
  const matcher = new RegExp(`(?<![\\p{L}\\p{N}_])(${patterns})(?![\\p{L}\\p{N}_])`, "giu");
  const terms: string[] = [];
  let nonce: string;
  do { nonce = randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase(); }
  while (source.toUpperCase().includes("FLUXTERM" + nonce));
  const text = source.replace(matcher, phrase => {
    if (terms.length >= 64) throw new AppError(400, "INVALID_PROMPT", "Mô tả có quá nhiều cụm chi tiết cần bảo vệ. Vui lòng rút gọn mô tả.");
    const index = terms.push(glossary[phrase.toLocaleLowerCase("vi")]) - 1;
    return `FLUXTERM${nonce}X${index}END`;
  });
  const fruitScene = simpleFruitScene(text, terms, nonce);
  return {
    // No normalization or other mutation at the provider boundary if no terms match.
    text: terms.length ? text : original,
    restore(translated: string): string {
      if (!terms.length) return translated;
      const seen = terms.map(() => 0);
      let unexpectedTokenCount = 0;
      const token = new RegExp(`FLUX\\s*TERM\\s*${nonce}\\s*X\\s*(\\d+)\\s*END`, "gi");
      const restored = translated.replace(token, (_whole, rawIndex: string) => {
        const index = Number(rawIndex);
        if (!Number.isSafeInteger(index) || index >= terms.length) {
          unexpectedTokenCount++;
          return _whole;
        }
        seen[index]++;
        return terms[index];
      });
      const diagnostics: PromptTermDiagnostics = {
        missingTermIndexes: seen.flatMap((count, index) => count === 0 ? [index] : []),
        duplicatedTermIndexes: seen.flatMap((count, index) => count > 1 ? [index] : []),
        unexpectedTokenCount,
        unresolvedMarker: restored.toUpperCase().includes(nonce),
      };
      if (diagnostics.missingTermIndexes.length || diagnostics.duplicatedTermIndexes.length ||
          diagnostics.unexpectedTokenCount || diagnostics.unresolvedMarker) throw new PromptTermTranslationError(diagnostics);
      // Validate every translation token before canonicalizing this bounded
      // subject-only description. Complex descriptions keep the full translation.
      return fruitScene ?? restored;
    },
  };
}
