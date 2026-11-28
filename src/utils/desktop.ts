import { invoke, isTauri } from "@tauri-apps/api/core";

// True when running inside the Tauri desktop app (Windows). The desktop app
// uses the plain web audio path; only window chrome/layout differ.
export function isDesktop() {
  return isTauri();
}

// Keep the computer awake (screen may still turn off) while a session runs.
// Best-effort: if the request fails the session still plays; the computer just
// follows its normal sleep settings.
export function setDesktopKeepAwake(enabled: boolean) {
  invoke("set_keep_awake", { enabled }).catch(() => {});
}
