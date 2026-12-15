// Desktop live-sync heartbeat (Calen running on a Mac). An iPhone app gets
// its recovery points from the app lifecycle: every unlock is a background →
// foreground transition, which reopens the poke socket and revalidates. On a
// Mac the window can stay on screen for hours without one, so a socket that
// died quietly (lid closed, Wi-Fi changed, a half-open TCP connection) was
// never noticed and the calendar stayed stale until the app was relaunched.
//
// The heartbeat closes that gap without native code: every tick schedules the
// normal cursor pull (a no-op pass when nothing changed, so staleness is
// bounded by one interval even with a dead socket), and a tick that arrives
// far later than due means the machine slept — the socket is then recycled so
// the live lane comes back too. Dependency-injected for unit tests.

export interface SyncHeartbeatDeps {
  intervalMs: number;
  now: () => number;
  revalidate: () => void;
  // The machine slept (or the process was frozen) since the last tick.
  onWake: () => void;
}

export function startSyncHeartbeat(deps: SyncHeartbeatDeps): () => void {
  let last = deps.now();
  const id = setInterval(() => {
    const t = deps.now();
    const gap = t - last;
    last = t;
    if (gap > deps.intervalMs * 3) deps.onWake();
    deps.revalidate();
  }, deps.intervalMs);
  return () => clearInterval(id);
}
