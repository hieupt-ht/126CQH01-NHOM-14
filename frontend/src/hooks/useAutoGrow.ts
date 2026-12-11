import { useEffect, useLayoutEffect, type RefObject } from "react";

/**
 * Grows a textarea with its content up to its CSS `max-height`; past that it scrolls.
 * Re-measures when the value changes and when the window is resized.
 */
export function useAutoGrow(ref: RefObject<HTMLTextAreaElement | null>, value: string) {
  const fit = () => {
    const element = ref.current;
    if (!element) return;
    element.style.height = "auto";
    const max = Number.parseFloat(getComputedStyle(element).maxHeight);
    const limit = Number.isFinite(max) ? max : Infinity;
    // scrollHeight excludes borders; add them back so the last line is not clipped.
    const borders = element.offsetHeight - element.clientHeight;
    const wanted = element.scrollHeight + borders;
    element.style.height = `${Math.min(wanted, limit)}px`;
    element.style.overflowY = wanted > limit ? "auto" : "hidden";
  };
  useLayoutEffect(fit, [value]);
  useEffect(() => {
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
}
