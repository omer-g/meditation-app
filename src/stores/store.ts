import { create } from "zustand";
import { clearPauseMark, clearSessionEndedMark } from "@/utils/session";

interface TimerState {
  durations: number[],
  duration: number,
  durationHydrated: boolean,
  isPlaying: boolean,
  progress: number,
  // True when `progress` was set as a catch-up (e.g. on resume, after the
  // interval was frozen in the background) and should be applied without the
  // width transition, so the bar snaps to the current value instead of
  // sweeping to it from a stale one. Cleared by the next normal update.
  snapProgress: boolean,
  // True from the moment the app is backgrounded until progress is recomputed
  // on return. The progress interval is frozen while backgrounded, so whatever
  // the bar holds is a leftover from before — it hides itself rather than show
  // a stale value, and reappears in the same commit as the fresh one.
  progressStale: boolean,
  showProgress: boolean,

  setDuration: (duration: number) => void,
  setDurationHydrated: (b: boolean) => void,
  setIsPlaying: (b: boolean) => void,
  setProgress: (n: number, snap?: boolean) => void,
  setProgressStale: (b: boolean) => void,
  setShowProgress: (b: boolean) => void,
  toggleShowProgress: () => void,

  startPauseTimer: (durationMs: number, onElapsed: () => void) => void,
  stopPauseTimer: () => void,

  startProgressInterval: (intervalId: ReturnType<typeof setInterval>) => void,
  stopProgressInterval: () => void,

  resetSession: () => void,
}

let pauseTimeout: ReturnType<typeof setTimeout> | null = null;
let progressInterval: ReturnType<typeof setInterval> | null = null;

export const useAppStore = create<TimerState>((set, get) => {
  const durations = [5, 10, 20, 30, 45];

  return {
    durations,
    duration: durations[0],
    durationHydrated: false,
    isPlaying: false,
    progress: 0,
    snapProgress: false,
    progressStale: false,
    showProgress: false,

    setDuration: (duration) => set({ duration }),
    setDurationHydrated: (b) => set({ durationHydrated: b }),
    setIsPlaying: (b) => set({ isPlaying: b }),
    // Writing a value is what makes the bar fresh again, so clear staleness
    // here: the un-hide and the new width land in one render.
    setProgress: (n, snap = false) =>
      set({ progress: n, snapProgress: snap, progressStale: false }),
    setProgressStale: (b) => set({ progressStale: b }),
    setShowProgress: (b) => set({ showProgress: b }),
    toggleShowProgress: () => set((s) => ({ showProgress: !s.showProgress })),

    startPauseTimer: (durationMs, onElapsed) => {
      get().stopPauseTimer();
      pauseTimeout = setTimeout(() => {
        pauseTimeout = null;
        onElapsed();
      }, durationMs);
    },
    stopPauseTimer: () => {
      if (pauseTimeout !== null) {
        clearTimeout(pauseTimeout);
        pauseTimeout = null;
      }
    },

    startProgressInterval: (intervalId) => {
      get().stopProgressInterval();
      progressInterval = intervalId;
    },
    stopProgressInterval: () => {
      if (progressInterval !== null) {
        clearInterval(progressInterval);
        progressInterval = null;
      }
    },

    resetSession: () => {
      get().stopProgressInterval();
      set({
        isPlaying: false,
        progress: 0,
        snapProgress: false,
        progressStale: false,
        showProgress: false,
      });
      clearPauseMark();
      clearSessionEndedMark();
    },
  };
});
