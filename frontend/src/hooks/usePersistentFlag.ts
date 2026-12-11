import { useCallback, useState } from "react";

function read(key: string): string | null {
  try { return window.localStorage.getItem(key); } catch { return null; }
}
function write(key: string, value: string) {
  try { window.localStorage.setItem(key, value); } catch { /* Storage may be blocked; the UI still works. */ }
}

/** A true/false UI preference remembered in this browser (not an account setting). */
export function usePersistentFlag(key: string, fallback: boolean): [boolean, (value: boolean) => void] {
  const [value, setValue] = useState(() => {
    const stored = read(key);
    return stored === null ? fallback : stored === "1";
  });
  const update = useCallback((next: boolean) => { setValue(next); write(key, next ? "1" : "0"); }, [key]);
  return [value, update];
}

/** A remembered set of ids, e.g. the thread groups the user closed. */
export function usePersistentSet(key: string): [ReadonlySet<string>, (id: string, present: boolean) => void] {
  const [ids, setIds] = useState<ReadonlySet<string>>(() => {
    try {
      const parsed: unknown = JSON.parse(read(key) ?? "[]");
      return new Set(Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string").slice(0, 500) : []);
    } catch { return new Set(); }
  });
  const toggle = useCallback((id: string, present: boolean) => {
    setIds((current) => {
      const next = new Set(current);
      if (present) next.add(id); else next.delete(id);
      write(key, JSON.stringify([...next].slice(-500)));
      return next;
    });
  }, [key]);
  return [ids, toggle];
}
