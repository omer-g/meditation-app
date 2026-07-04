import { describe, it, expect, vi, beforeEach } from "vitest";

// In-memory stand-in for @capacitor/preferences so the pure time/marker logic
// can be tested without a native bridge.
const store = new Map<string, string>();
vi.mock("@capacitor/preferences", () => ({
  Preferences: {
    get: async ({ key }: { key: string }) => ({ value: store.get(key) ?? null }),
    set: async ({ key, value }: { key: string; value: string }) => {
      store.set(key, value);
    },
    remove: async ({ key }: { key: string }) => {
      store.delete(key);
    },
  },
}));

import {
  MAX_PAUSE_MS,
  PAUSE_KEY,
  SESSION_ENDED_KEY,
  sessionNeedsReset,
  hasSessionEnded,
} from "@/utils/session";

beforeEach(() => {
  store.clear();
  vi.useRealTimers();
});

describe("sessionNeedsReset", () => {
  it("is false when there is no pause mark", async () => {
    expect(await sessionNeedsReset()).toBe(false);
  });

  it("is false while the pause is within the grace window", async () => {
    const now = 1_000_000;
    vi.useFakeTimers().setSystemTime(now);
    store.set(PAUSE_KEY, String(now - (MAX_PAUSE_MS - 1)));
    expect(await sessionNeedsReset()).toBe(false);
  });

  it("is false exactly at the grace boundary (elapsed == MAX_PAUSE_MS)", async () => {
    const now = 1_000_000;
    vi.useFakeTimers().setSystemTime(now);
    store.set(PAUSE_KEY, String(now - MAX_PAUSE_MS));
    // sessionNeedsReset uses elapsed > MAX_PAUSE_MS, so equal is NOT stale.
    expect(await sessionNeedsReset()).toBe(false);
  });

  it("is true once the pause exceeds the grace window", async () => {
    const now = 1_000_000;
    vi.useFakeTimers().setSystemTime(now);
    store.set(PAUSE_KEY, String(now - (MAX_PAUSE_MS + 1)));
    expect(await sessionNeedsReset()).toBe(true);
  });
});

describe("hasSessionEnded", () => {
  it("is false when the marker is absent", async () => {
    expect(await hasSessionEnded()).toBe(false);
  });

  it("is true when the marker is present", async () => {
    store.set(SESSION_ENDED_KEY, String(Date.now()));
    expect(await hasSessionEnded()).toBe(true);
  });
});
