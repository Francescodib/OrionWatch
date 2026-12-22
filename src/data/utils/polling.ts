import { useCallback, useSyncExternalStore } from "react";

export interface PollingResult<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  lastUpdated: Date | null;
}

type Fetcher<T> = (signal: AbortSignal) => Promise<T>;

interface PollingEntry {
  snapshot: PollingResult<unknown>;
  listeners: Set<() => void>;
  fetchFn: Fetcher<unknown>;
  intervalMs: number;
  timer: ReturnType<typeof setTimeout> | undefined;
  /** Non-null while a request is in flight. */
  controller: AbortController | null;
}

const INITIAL: PollingResult<never> = {
  data: null,
  error: null,
  loading: true,
  lastUpdated: null,
};
const DISABLED: PollingResult<never> = { ...INITIAL, loading: false };

/**
 * One entry per key, shared by every component polling that key. Entries
 * outlive their subscribers so that remounting a panel (tab switch, layout
 * change) reuses fresh data instead of hitting the network again.
 */
const entries = new Map<string, PollingEntry>();

function publish(entry: PollingEntry, patch: Partial<PollingResult<unknown>>) {
  entry.snapshot = { ...entry.snapshot, ...patch };
  entry.listeners.forEach((notify) => notify());
}

async function run(entry: PollingEntry) {
  const controller = new AbortController();
  entry.controller = controller;

  let patch: Partial<PollingResult<unknown>>;
  try {
    const data = await entry.fetchFn(controller.signal);
    patch = { data, error: null, loading: false, lastUpdated: new Date() };
  } catch (err) {
    patch = {
      error: err instanceof Error ? err.message : "Unknown error",
      loading: false,
    };
  }

  // stop() already detached this request — a newer one may be running.
  if (controller.signal.aborted) return;
  entry.controller = null;
  publish(entry, patch);
  schedule(entry, entry.intervalMs);
}

function schedule(entry: PollingEntry, delayMs: number) {
  clearTimeout(entry.timer);
  if (entry.listeners.size === 0 || document.hidden) return;
  entry.timer = setTimeout(() => void run(entry), delayMs);
}

/** Fetch now if the data is stale, otherwise when it becomes so. */
function resume(entry: PollingEntry) {
  if (entry.controller) return;
  const { lastUpdated } = entry.snapshot;
  const age = lastUpdated ? Date.now() - lastUpdated.getTime() : Infinity;
  schedule(entry, Math.max(0, entry.intervalMs - age));
}

function stop(entry: PollingEntry) {
  clearTimeout(entry.timer);
  entry.controller?.abort();
  entry.controller = null;
}

// Background tabs don't poll; they catch up as soon as they are visible.
document.addEventListener("visibilitychange", () => {
  for (const entry of entries.values()) {
    if (document.hidden) clearTimeout(entry.timer);
    else if (entry.listeners.size > 0) resume(entry);
  }
});

/**
 * Poll `fetchFn` every `intervalMs` while at least one component is mounted.
 * `key` identifies the resource: all callers with the same key share a single
 * request loop, so they must pass an equivalent fetcher and interval.
 */
export function usePolling<T>(
  key: string,
  fetchFn: Fetcher<T>,
  intervalMs: number,
  enabled: boolean = true,
): PollingResult<T> {
  const subscribe = useCallback(
    (notify: () => void) => {
      if (!enabled) return () => {};

      let entry = entries.get(key);
      if (!entry) {
        entry = {
          snapshot: INITIAL,
          listeners: new Set(),
          fetchFn,
          intervalMs,
          timer: undefined,
          controller: null,
        };
        entries.set(key, entry);
      }
      const current = entry;
      current.fetchFn = fetchFn;
      current.intervalMs = intervalMs;
      current.listeners.add(notify);
      if (current.listeners.size === 1) resume(current);

      return () => {
        current.listeners.delete(notify);
        if (current.listeners.size === 0) stop(current);
      };
    },
    [key, fetchFn, intervalMs, enabled],
  );

  const getSnapshot = () =>
    enabled ? (entries.get(key)?.snapshot ?? INITIAL) : DISABLED;

  return useSyncExternalStore(subscribe, getSnapshot) as PollingResult<T>;
}
