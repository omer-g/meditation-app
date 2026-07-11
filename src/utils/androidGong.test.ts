import { describe, it, expect, vi, beforeEach } from "vitest";

// --- Mocks for the native/bridge boundary --------------------------------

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

let native = true;
vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => native },
}));

// vi.mock is hoisted above normal declarations, so the spies its factories
// reference must be created in a hoisted block too (vi.hoisted) — otherwise
// they're not initialized when the factory runs.
const { gong, resetSession } = vi.hoisted(() => ({
  // The registered plugin — each method is a spy we can steer per test.
  gong: {
    schedule: vi.fn(async () => {}),
    cancel: vi.fn(async () => {}),
    isSessionScheduled: vi.fn(async () => ({ value: true })),
    canScheduleExactAlarms: vi.fn(async () => ({ value: true })),
    openExactAlarmSettings: vi.fn(async () => {}),
    getGongDurationMs: vi.fn(async () => ({ value: 49_500 })),
  },
  // The store — only resetSession is exercised by resetSessionIfStale.
  resetSession: vi.fn(),
}));
vi.mock("@/utils/gongAlarmPlugin", () => ({ GongAlarm: gong }));
vi.mock("@/stores/store", () => ({
  useAppStore: { getState: () => ({ resetSession }) },
}));

import {
  scheduleGong,
  resetSessionIfStale,
  isGongFullyFinished,
  SESSION_END_AT_KEY,
} from "@/utils/androidGong";
import { PAUSE_KEY, SESSION_ENDED_KEY, MAX_PAUSE_MS } from "@/utils/session";

beforeEach(() => {
  store.clear();
  native = true;
  vi.clearAllMocks();
  vi.useRealTimers();
  // Restore default happy-path plugin responses cleared above.
  gong.canScheduleExactAlarms.mockResolvedValue({ value: true });
  gong.getGongDurationMs.mockResolvedValue({ value: 49_500 });
  gong.isSessionScheduled.mockResolvedValue({ value: true });
});

// --- scheduleGong: the three named outcomes ------------------------------

describe("scheduleGong", () => {
  it("returns not-native off-device and schedules nothing", async () => {
    native = false;
    const result = await scheduleGong(10);
    expect(result).toEqual({ status: "not-native" });
    expect(gong.schedule).not.toHaveBeenCalled();
  });

  it("returns needs-permission and opens settings (no session) when exact alarms are blocked", async () => {
    gong.canScheduleExactAlarms.mockResolvedValue({ value: false });
    const result = await scheduleGong(10);
    expect(result).toEqual({ status: "needs-permission" });
    expect(gong.openExactAlarmSettings).toHaveBeenCalledOnce();
    expect(gong.schedule).not.toHaveBeenCalled();
    // No session markers should be written on the denied path.
    expect(store.get(SESSION_END_AT_KEY)).toBeUndefined();
  });

  it("schedules and returns endAt when permitted", async () => {
    const now = 2_000_000;
    vi.useFakeTimers().setSystemTime(now);
    const result = await scheduleGong(10);
    expect(result).toEqual({ status: "scheduled", endAt: now + 10 * 60 * 1000 });
    expect(gong.schedule).toHaveBeenCalledWith({ endAt: now + 10 * 60 * 1000 });
    expect(store.get(SESSION_END_AT_KEY)).toBe(String(now + 10 * 60 * 1000));
  });
});

// --- isGongFullyFinished: the endAt + gongDuration boundary --------------

describe("isGongFullyFinished", () => {
  it("is false with no session", async () => {
    expect(await isGongFullyFinished()).toBe(false);
  });

  it("is false while the gong tail is still playing", async () => {
    const now = 5_000_000;
    vi.useFakeTimers().setSystemTime(now);
    // endAt just barely in the past; tail (49.5s) not yet elapsed.
    store.set(SESSION_END_AT_KEY, String(now - 1_000));
    expect(await isGongFullyFinished()).toBe(false);
  });

  it("is true once endAt + gongDuration has passed", async () => {
    const now = 5_000_000;
    vi.useFakeTimers().setSystemTime(now);
    store.set(SESSION_END_AT_KEY, String(now - 49_500 - 1));
    expect(await isGongFullyFinished()).toBe(true);
  });
});

// --- resetSessionIfStale: the OR-chain -----------------------------------

describe("resetSessionIfStale", () => {
  it("does nothing for a live, un-ended, still-playing session", async () => {
    const now = 6_000_000;
    vi.useFakeTimers().setSystemTime(now);
    store.set(SESSION_END_AT_KEY, String(now + 60_000)); // ends in the future
    await resetSessionIfStale();
    expect(resetSession).not.toHaveBeenCalled();
    expect(gong.cancel).not.toHaveBeenCalled();
  });

  it("resets when the pause grace window elapsed", async () => {
    const now = 6_000_000;
    vi.useFakeTimers().setSystemTime(now);
    store.set(PAUSE_KEY, String(now - (MAX_PAUSE_MS + 1)));
    await resetSessionIfStale();
    expect(resetSession).toHaveBeenCalledOnce();
    expect(gong.cancel).toHaveBeenCalledOnce();
  });

  it("resets when the web session-ended marker is set", async () => {
    store.set(SESSION_ENDED_KEY, String(Date.now()));
    await resetSessionIfStale();
    expect(resetSession).toHaveBeenCalledOnce();
    expect(gong.cancel).toHaveBeenCalledOnce();
  });

  it("resets when the native gong has fully finished", async () => {
    const now = 6_000_000;
    vi.useFakeTimers().setSystemTime(now);
    store.set(SESSION_END_AT_KEY, String(now - 49_500 - 1));
    await resetSessionIfStale();
    expect(resetSession).toHaveBeenCalledOnce();
    expect(gong.cancel).toHaveBeenCalledOnce();
  });
});
