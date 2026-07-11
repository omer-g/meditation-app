import { Capacitor } from "@capacitor/core";
import { Preferences } from "@capacitor/preferences";
import { GongAlarm } from "@/utils/gongAlarmPlugin";
import { sessionNeedsReset, hasSessionEnded } from "@/utils/session";
import { useAppStore } from "@/stores/store";

export const SESSION_END_AT_KEY = "session-end-at";
export const SESSION_START_AT_KEY = "session-start-at";

export function isNative() {
  return Capacitor.isNativePlatform();
}

let cachedGongDurationMs: number | null = null;

export async function getGongDurationMs(): Promise<number> {
  if (cachedGongDurationMs !== null) return cachedGongDurationMs;
  const { value } = await GongAlarm.getGongDurationMs();
  cachedGongDurationMs = value;
  return value;
}

// Probe the gong duration once at app open so playNative never has to await a
// native bridge call at the critical "user tapped play" moment. The file never
// changes at runtime, so the cached value is stable. Best-effort: if it fails
// here it is retried lazily by getGongDurationMs().
export async function warmGongDurationCache() {
  if (!isNative()) return;
  try {
    await getGongDurationMs();
  } catch {
    // ignore — getGongDurationMs will try again on demand.
  }
}

export async function markSession(startAt: number, endAt: number) {
  await Preferences.set({ key: SESSION_START_AT_KEY, value: startAt.toString() });
  await Preferences.set({ key: SESSION_END_AT_KEY, value: endAt.toString() });
}

export async function clearSession() {
  await Preferences.remove({ key: SESSION_START_AT_KEY });
  await Preferences.remove({ key: SESSION_END_AT_KEY });
}

export async function getSessionStartAt(): Promise<number | null> {
  const { value } = await Preferences.get({ key: SESSION_START_AT_KEY });
  return value ? parseInt(value, 10) : null;
}

export async function getSessionEndAt(): Promise<number | null> {
  const { value } = await Preferences.get({ key: SESSION_END_AT_KEY });
  return value ? parseInt(value, 10) : null;
}

// Whether the gong alarm is still registered with the OS. Only meaningful
// before `endAt`: a false result there means the alarm was dropped (force-stop)
// rather than legitimately fired. After the alarm fires it is consumed, so this
// returns false during the gong tail even for a live session — don't use it then.
export async function isSessionScheduled(): Promise<boolean> {
  if (!isNative()) return false;
  const { value } = await GongAlarm.isSessionScheduled();
  return value;
}

export async function isGongFullyFinished(): Promise<boolean> {
  const endAt = await getSessionEndAt();
  if (endAt === null) return false;
  const gongDurationMs = await getGongDurationMs();
  return Date.now() >= endAt + gongDurationMs;
}

// The outcome of trying to schedule a gong. Distinguishing these lets the caller
// react to each explicitly instead of collapsing "wrong platform" and "user
// hasn't granted the exact-alarm permission" into one indistinguishable null.
//  - scheduled:        the alarm is set; endAt is the nominal session end.
//  - needs-permission: exact-alarm permission is off; we opened its settings
//                      screen so the user can grant it. No session started.
//  - not-native:       running as a web app (unreachable from the native-gated
//                      play path, but the platform guard still returns it).
export type ScheduleResult =
  | { status: "scheduled"; endAt: number }
  | { status: "needs-permission" }
  | { status: "not-native" };

export async function scheduleGong(minutes: number): Promise<ScheduleResult> {
  if (!isNative()) return { status: "not-native" };

  const { value: canScheduleExact } = await GongAlarm.canScheduleExactAlarms();
  if (!canScheduleExact) {
    // No permission → no session starts. Open the system settings screen (the
    // only way to grant this on Android 12/12L) so the next play press can
    // succeed. Auto-granted and non-revocable on Android 13+, so this branch
    // is effectively 12/12L-only.
    await GongAlarm.openExactAlarmSettings();
    return { status: "needs-permission" };
  }

  const startAt = Date.now();
  const endAt = startAt + minutes * 60 * 1000;
  await markSession(startAt, endAt);
  await GongAlarm.schedule({ endAt });

  return { status: "scheduled", endAt };
}

export async function cancelGong() {
  if (!isNative()) return;
  await GongAlarm.cancel();
  await clearSession();
}

// Reset the session if it is no longer live: the pause grace window elapsed, a
// web session's <audio> ended, or a native gong finished its full tail. Shared
// by the cold-start hydrate (App.tsx) and the resume path (ActionButton), where
// it must run BEFORE restoreNativeSession so a dead session is cleared before
// restore reads its markers — the two used to be separate resume listeners that
// could race.
export async function resetSessionIfStale() {
  const needsReset = await sessionNeedsReset();
  const sessionWasEnded = await hasSessionEnded();
  const gongFullyFinished = await isGongFullyFinished();

  if (needsReset || sessionWasEnded || gongFullyFinished) {
    useAppStore.getState().resetSession();
    await cancelGong();
  }
}
