import { useSyncExternalStore } from "react";

/**
 * The documents open as tabs in this browser, in tab order.
 *
 * Kept in localStorage like the recent list, and for the same reason: the
 * server has no business knowing which documents one person has together.
 * Switching tabs changes the address; the editor reopens from this browser's
 * own copy of the document, so it is there at once and catches up from the
 * server behind it.
 */

const KEY = "code-together:tabs";
const LIMIT = 20;
const listeners = new Set<() => void>();
let cache: string[] | null = null;

function read(): string[] {
  if (cache) return cache;
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    cache = Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  }
  catch {
    cache = [];
  }
  return cache;
}

function write(next: string[]): void {
  cache = next.slice(0, LIMIT);
  try {
    localStorage.setItem(KEY, JSON.stringify(cache));
  }
  catch {}
  listeners.forEach((listener) => listener());
}

// Another window of the same browser changing the tabs.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key !== KEY) return;
    cache = null;
    listeners.forEach((listener) => listener());
  });
}

/** Makes sure the document being looked at has a tab, appended at the end. */
export function openTab(id: string): void {
  const tabs = read();
  if (!tabs.includes(id)) write([...tabs, id]);
}

/** Closes a tab and says which one to show instead, if it was the current one. */
export function closeTab(id: string): string | null {
  const tabs = read();
  const at = tabs.indexOf(id);
  const next = tabs.filter((tab) => tab !== id);
  write(next);
  return next[Math.min(at, next.length - 1)] ?? null;
}

export function useTabs(): string[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    read,
    () => [],
  );
}
