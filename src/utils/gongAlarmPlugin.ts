import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";

export interface GongAlarmPlugin {
  schedule(options: { endAt: number }): Promise<void>;
  cancel(): Promise<void>;
  isSessionScheduled(): Promise<{ value: boolean }>;
  canScheduleExactAlarms(): Promise<{ value: boolean }>;
  openExactAlarmSettings(): Promise<void>;
  getGongDurationMs(): Promise<{ value: number }>;

  // Fired only when a call delays the gong (the irregular path). The normal
  // gong plays at endAt, which the web already tracks, so it emits nothing.
  addListener(
    eventName: "gongWaitStarted",
    listener: () => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "gongWaitEnded",
    listener: (data: { startedAt: number }) => void,
  ): Promise<PluginListenerHandle>;
}

export const GongAlarm = registerPlugin<GongAlarmPlugin>("GongAlarm");
