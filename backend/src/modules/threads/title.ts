export const DEFAULT_THREAD_TITLE = "Cuộc tạo ảnh";
export const MAX_THREAD_TITLE_LENGTH = 120;
const PROMPT_TITLE_CODE_POINTS = 60;
const FORK_SUFFIX = " (nhánh)";
const ELLIPSIS = "…";

/**
 * Takes whole code points (never half a surrogate pair) while staying within both a
 * code-point budget and a UTF-16 length budget (the schema maxlength counts UTF-16 units).
 */
function takeCodePoints(text: string, maxCodePoints: number, maxUnits: number): { value: string; truncated: boolean } {
  const codePoints = Array.from(text);
  let value = "";
  let taken = 0;
  for (const codePoint of codePoints) {
    if (taken === maxCodePoints || value.length + codePoint.length > maxUnits) break;
    value += codePoint;
    taken++;
  }
  return { value, truncated: taken < codePoints.length };
}

export function threadTitleFromPrompt(prompt: string): string {
  const normalized = prompt.normalize("NFC").replace(/\s+/g, " ").trim();
  if (!normalized) return DEFAULT_THREAD_TITLE;
  const { value, truncated } = takeCodePoints(normalized, PROMPT_TITLE_CODE_POINTS, MAX_THREAD_TITLE_LENGTH - ELLIPSIS.length);
  if (!truncated) return value;
  const head = value.trimEnd();
  return head ? head + ELLIPSIS : DEFAULT_THREAD_TITLE;
}

export function forkTitle(parentTitle: string): string {
  const budget = MAX_THREAD_TITLE_LENGTH - FORK_SUFFIX.length;
  const base = takeCodePoints(parentTitle.normalize("NFC").trim(), budget, budget).value.trimEnd();
  return (base || DEFAULT_THREAD_TITLE) + FORK_SUFFIX;
}
