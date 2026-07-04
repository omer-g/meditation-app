import { useEffect } from "react";
import { Center, Stack, Transition } from "@mantine/core";
import { Preferences } from "@capacitor/preferences";
import { App as CapacitorApp } from "@capacitor/app";

import { useAppStore } from "./stores/store";
import { sessionNeedsReset, hasSessionEnded } from "@/utils/session";
import { isGongFullyFinished, cancelGong, warmGongDurationCache } from "@/utils/androidGong";

import { ActionButton } from "@/components/ActionButton";
import { DurationSelect } from "@/components/DurationSelect";
import { ProgressBar } from "@/components/ProgressBar";

import "@/style.css";
import "@mantine/core/styles.css";

async function resetSessionIfStale() {
  const needsReset = await sessionNeedsReset();
  const sessionWasEnded = await hasSessionEnded();
  const gongFullyFinished = await isGongFullyFinished();

  if (needsReset || sessionWasEnded || gongFullyFinished) {
    useAppStore.getState().resetSession();
    await cancelGong();
  }
}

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

    const listenerPromise = CapacitorApp.addListener("resume", () => {
      resetSessionIfStale();
    });

    return () => {
      listenerPromise.then((listener) => listener.remove());
    };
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
