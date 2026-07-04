import { useEffect } from "react";
import { Center, Stack, Transition } from "@mantine/core";
import { Preferences } from "@capacitor/preferences";

import { useAppStore } from "./stores/store";
import { resetSessionIfStale, warmGongDurationCache } from "@/utils/androidGong";

import { ActionButton } from "@/components/ActionButton";
import { DurationSelect } from "@/components/DurationSelect";
import { ProgressBar } from "@/components/ProgressBar";

import "@/style.css";
import "@mantine/core/styles.css";

export default function App() {
  const setDuration = useAppStore(s => s.setDuration);
  const setDurationHydrated = useAppStore(s => s.setDurationHydrated);
  const durationHydrated = useAppStore(s => s.durationHydrated);

  useEffect(() => {
    const hydrate = async () => {
      const { value } = await Preferences.get({ key: "last-duration" });
      if (value) setDuration(Number(value));

      await warmGongDurationCache();
      await resetSessionIfStale();

      setDurationHydrated(true);
    };

    hydrate();
    // The resume-time reset is consolidated with restoreNativeSession into a
    // single ordered listener in ActionButton, so App only runs the cold-start
    // reset above. This keeps "reset stale, then restore" deterministic instead
    // of racing two independent resume listeners.
  }, []);

  return (
    <Transition mounted={durationHydrated} transition="fade" duration={500}>
      {(styles) => (
        <div style={styles}>
          <Center h={400}>
            <Stack gap="xl" align="center" style={{ width: "fit-content" }}>
              <DurationSelect />
              <ActionButton />
              <ProgressBar />
            </Stack>
          </Center>
        </div>
      )}
    </Transition>
  );
}
