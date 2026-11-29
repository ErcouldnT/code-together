import { useSyncExternalStore } from "react";

/** How this browser shows documents: on A4 pages, and with rulers. Not part of the document. */
export interface ViewPrefs {
  pages: boolean;
  ruler: boolean;
}

const KEY = "code-together:view";
const listeners = new Set<() => void>();
let cache: ViewPrefs | null = null;

function read(): ViewPrefs {
  if (cache) return cache;
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<ViewPrefs>;
    cache = { pages: parsed.pages === true, ruler: parsed.ruler === true };
  }
  catch {
    cache = { pages: false, ruler: false };
  }
  return cache;
}

export function setViewPref(key: keyof ViewPrefs, value: boolean): void {
  cache = { ...read(), [key]: value };
  try {
    localStorage.setItem(KEY, JSON.stringify(cache));
  }
  catch {}
  listeners.forEach((listener) => listener());
}

export function useViewPrefs(): ViewPrefs {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    read,
    read,
  );
}
