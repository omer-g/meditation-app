import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";

export interface GongAlarmPlugin {
  schedule(options: { endAt: number }): Promise<void>;
  cancel(): Promise<void>;
  isSessionScheduled(): Promise<{ value: boolean }>;
  canScheduleExactAlarms(): Promise<{ value: boolean }>;
  openExactAlarmSettings(): Promise<void>;
  getGongDurationMs(): Promise<{ value: number }>;

  // Fired only when a call delays a gong (the irregular path). The normal gong
  // plays at its expected time, which the web already tracks, so it emits nothing.
  addListener(
    eventName: "gongWaitStarted",
    listener: () => void,
  ): Promise<PluginListenerHandle>;
  // gongWaitEnded payload disambiguates three outcomes:
  //  - endAt present (> 0)  → opening-gong resumed; native pushed the whole
  //    session end to this value (bar end = endAt + closing gong duration).
  //  - startedAt > 0        → closing-gong (re)started at startedAt; bar tracks
  //    the gong tail from there.
  //  - startedAt 0, no endAt → the call outlasted the grace window; abort.
  addListener(
    eventName: "gongWaitEnded",
    listener: (data: { startedAt: number; endAt?: number }) => void,
  ): Promise<PluginListenerHandle>;
}

export const GongAlarm = registerPlugin<GongAlarmPlugin>("GongAlarm");
