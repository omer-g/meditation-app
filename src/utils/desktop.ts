import { isTauri } from "@tauri-apps/api/core";

// True when running inside the Tauri desktop app (Windows). The desktop app
// uses the plain web audio path; only window chrome/layout differ.
export function isDesktop() {
  return isTauri();
}
