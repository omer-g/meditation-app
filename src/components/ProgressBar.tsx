import { useAppStore } from "@/stores/store";
import { Progress } from "@mantine/core";

export const ProgressBar = () => {
  const isPlaying = useAppStore((s) => s.isPlaying);
  const progress = useAppStore((s) => s.progress);
  const snapProgress = useAppStore((s) => s.snapProgress);
  const progressStale = useAppStore((s) => s.progressStale);
  const showProgress = useAppStore((s) => s.showProgress);

  return (
    <Progress size="xl" value={progress} w="70%"
      // 100ms (Mantine's default) smooths the 250ms ticks into a steady climb,
      // but it would also animate a resume catch-up — showing the stale value
      // sliding to the current one. Snapped updates skip the transition.
      transitionDuration={snapProgress ? 0 : 100}
      style={{
        visibility:
          isPlaying && showProgress && !progressStale ? "visible" : "hidden",
      }}
      styles={{ root: { height: 32 } }}
    />
  );
}