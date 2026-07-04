import { Capacitor } from "@capacitor/core";
import { Preferences } from "@capacitor/preferences";
import { GongAlarm } from "@/utils/gongAlarmPlugin";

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
  return value ? parseInt(value) : null;
}

export async function getSessionEndAt(): Promise<number | null> {
  const { value } = await Preferences.get({ key: SESSION_END_AT_KEY });
  return value ? parseInt(value) : null;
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

export async function scheduleGong(minutes: number): Promise<number | null> {
  if (!isNative()) return null;

  const { value: canScheduleExact } = await GongAlarm.canScheduleExactAlarms();
  if (!canScheduleExact) {
    await GongAlarm.openExactAlarmSettings();
    return null;
  }

  const startAt = Date.now();
  const endAt = startAt + minutes * 60 * 1000;
  await markSession(startAt, endAt);
  await GongAlarm.schedule({ endAt });

  return endAt;
}

export async function cancelGong() {
  if (!isNative()) return;
  await GongAlarm.cancel();
  await clearSession();
}
