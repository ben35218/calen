import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { createRecordSocket, RecordSocketManager } from '../lib/recordSocket';
import { registerPushSyncTask, unregisterPushSyncTask, consumeReplicaDirty } from '../lib/pushSync';
import { scheduleRevalidate } from '../lib/calendarData';
import { queryClient } from '../lib/queryClient';
import { runsOnMac } from '../lib/runsOnMac';
import { startSyncHeartbeat } from '../lib/syncHeartbeat';

// How often a Mac re-checks the server when no poke arrived (see lib/syncHeartbeat).
const DESKTOP_HEARTBEAT_MS = 60_000;

// Real-time calendar sync wiring (mounted once in RootNavigator). Three lanes,
// all converging on the same cursor pull:
//   1. Foreground: the poke WebSocket (lib/recordSocket) — a housemate's write
//      pokes this device within moments; connected while the app is active,
//      torn down in the background (iOS would kill it anyway).
//   2. Background: the silent-push task (lib/pushSync) refreshes the replica
//      while the app is backgrounded; on return to foreground its dirty flag
//      invalidates ['calendar'] so the fresh replica actually paints.
//   3. Every foreground transition schedules a revalidate regardless — the
//      floor that covers whatever the other two lanes missed.
// On a Mac the app is never suspended and its window stays visible while
// another app is in front, so the socket stays open through "background", and
// a once-a-minute heartbeat stands in for the lifecycle recovery points a Mac
// window doesn't get (sleep/wake recycles the socket).
export function useRecordSync(enabled: boolean) {
  const managerRef = useRef<RecordSocketManager | null>(null);

  useEffect(() => {
    if (!enabled) return;

    const desktop = runsOnMac();
    const manager = createRecordSocket();
    managerRef.current = manager;
    manager.start();
    void registerPushSyncTask();

    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        manager.start();
        void consumeReplicaDirty().then((dirty) => {
          if (dirty) queryClient.invalidateQueries({ queryKey: ['calendar'] });
        });
        scheduleRevalidate();
      } else if (state === 'background' && !desktop) {
        manager.stop();
      }
    });

    const stopHeartbeat = desktop
      ? startSyncHeartbeat({
          intervalMs: DESKTOP_HEARTBEAT_MS,
          now: Date.now,
          onWake: () => {
            manager.stop();
            manager.start();
          },
          revalidate: () => {
            manager.start(); // no-op while running; revives a stopped manager
            scheduleRevalidate();
          },
        })
      : () => {};

    return () => {
      sub.remove();
      stopHeartbeat();
      manager.stop();
      managerRef.current = null;
      void unregisterPushSyncTask();
    };
  }, [enabled]);
}
