import { registerPlugin } from "@capacitor/core";

export interface GongAlarmPlugin {
  schedule(options: { endAt: number }): Promise<void>;
  cancel(): Promise<void>;
  isSessionScheduled(): Promise<{ value: boolean }>;
  canScheduleExactAlarms(): Promise<{ value: boolean }>;
  openExactAlarmSettings(): Promise<void>;
  getGongDurationMs(): Promise<{ value: number }>;
}

export const GongAlarm = registerPlugin<GongAlarmPlugin>("GongAlarm");
