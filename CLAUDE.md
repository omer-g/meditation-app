# CLAUDE.md

Guidance for working in this repo. Scope note: **Android native is where the complexity is. Web is deliberately minimal and mostly out of scope** — don't touch it unless asked.

## What this app is

A deliberately minimal meditation timer: one button, no settings. Pick a duration, tap, a gong sounds at the end. Durations are `[5, 10, 20, 30, 45]` minutes (`src/stores/store.ts`). Do not add UI complexity.

Stack: React 19 + Vite + Mantine + Zustand, wrapped in Capacitor 7 for Android.

## Build, install, and test on Android

The test device is Xiaomi/MIUI, which **blocks `adb install` / `cap run` auto-deploy** (`INSTALL_FAILED_USER_RESTRICTED`). The working flow is push-to-Downloads, then the user taps to install:

```
pnpm build
pnpm exec cap sync android
cd android && ./gradlew.bat :app:assembleDebug
adb push app/build/outputs/apk/debug/app-debug.apk /sdcard/Download/meditation-gong-dev.apk
```

Then ask the user to tap-install `meditation-gong-dev.apk` from Files/Downloads.

- **Native (Java/Android/res) changes require a full reinstall — there is no hot reload for them.** Only the web layer hot-reloads (via the live-reload server).
- **`adb` is not on PATH.** PowerShell: `"$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"`. Bash: `/c/Users/omer.d/AppData/Local/Android/Sdk/platform-tools/adb.exe`.
- Test device id: `b8a0fb89`. Dev app id: `com.meditationgong.app.dev` (isolated from the real `com.meditationgong.app`).
- **Inspect live notifications** with `adb shell dumpsys notification --noredact` — shows what's actually posted (`android.largeIcon`, `android.showWhen`, channel config, etc.), which is how to verify notification code rather than guessing.

Live-reload (web only) works over USB: `adb reverse tcp:5174 tcp:5174` + the `server.url` block in `capacitor.config.ts` + `pnpm exec vite --host 127.0.0.1 --port 5174` (port 5174 because 5173 is taken).

## Capacitor version pinning

Core is Capacitor **7.4.0**. **Pin every `@capacitor/*` package to the 7.x line** — npm defaults to 8.x, which is incompatible. E.g. `@capacitor/app@7.0.2`.

## Native audio architecture (Android)

The gong must sound at the exact session-end moment even with the phone asleep/screen off, and must play through headphones (not forced to speaker). This is done with custom native Java, not just Capacitor config:

- An **exact alarm** (`AlarmManager.setExactAndAllowWhileIdle`) wakes the app; **the app plays the gong itself** with normal media audio attributes (`USAGE_MEDIA` / `CONTENT_TYPE_MUSIC`), which respects the active output route.
- Do **not** use `USAGE_ALARM`: it forces audio to the speaker even with headphones connected (AOSP-level rule in `Engine.cpp`, `STRATEGY_SONIFICATION`). This is why `@capacitor/local-notifications` was abandoned.
- A foreground service (`GongPlaybackService`, type `mediaPlayback`) runs the whole session showing one silent low-priority "Session in progress" notification.

Key files: `GongAlarmPlugin.java`, `GongPlaybackService.java`, `src/utils/gongAlarmPlugin.ts`, `src/utils/androidGong.ts`, `src/components/ActionButton.tsx` (native path).

See `context/android-freeze-fix.md` for the full history and the subtle bugs already found and fixed — read it before changing native audio/notification/lifecycle code.

## Invariants — do not relitigate

- **Progress bar** climbs smoothly through the nominal session AND the full gong tail, reaching 100% / returning to the play button only when the entire gong recording finishes. It runs against `visualEndAt = endAt + gongDurationMs`. Do NOT make it jump to 100% early or add a separate "gong playing" state.
- **`markSessionEnded()` is web-only.** On native, session-end and audio-end don't coincide (the gong plays ~49.5s past nominal end). Native staleness is `isGongFullyFinished()` (`Date.now() >= endAt + gongDurationMs`). Calling `markSessionEnded()` on native cut the gong off on resume — see the handout.
- **Gong file** (`android/app/src/main/res/raw/end_gong.wav`) is the full ~49.5s untrimmed recording (trailing silence baked in). Do not trim it.
- **Gong duration is not hardcoded** — it's probed at runtime via `MediaPlayer.getDuration()` so the file can be swapped without JS changes.

## Before a real release build

- **No live-reload `server` block** should be present in `capacitor.config.ts` — it breaks a production APK. (Currently already absent; if you re-add it for live-reload dev, strip it before a release build.)
- **Release signing is wired conditionally** in `android/app/build.gradle`: it applies a release `signingConfig` only when `KEYSTORE_PATH` is set in the env (also reads `KEY_ALIAS`, `KEY_PASSWORD`, `KEYSTORE_PASSWORD`). With no keystore env vars the release build stays cleanly **unsigned** — it does not fail. So a release build silently produces an unsigned APK unless those four vars are exported. Verify the credentials/config are correct before the (irreversible) signing step.
