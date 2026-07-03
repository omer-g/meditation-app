import { Capacitor } from "@capacitor/core";
import { Preferences } from "@capacitor/preferences";
import { GongAlarm } from "@/utils/gongAlarmPlugin";

export const SESSION_END_AT_KEY = "session-end-at";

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

export async function markSessionEndAt(endAt: number) {
  await Preferences.set({ key: SESSION_END_AT_KEY, value: endAt.toString() });
}

export async function clearSessionEndAt() {
  await Preferences.remove({ key: SESSION_END_AT_KEY });
}

export async function getSessionEndAt(): Promise<number | null> {
  const { value } = await Preferences.get({ key: SESSION_END_AT_KEY });
  return value ? parseInt(value) : null;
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

  const endAt = Date.now() + minutes * 60 * 1000;
  await markSessionEndAt(endAt);
  await GongAlarm.schedule({ endAt });

  return endAt;
}

export async function cancelGong() {
  if (!isNative()) return;
  await GongAlarm.cancel();
  await clearSessionEndAt();
}
