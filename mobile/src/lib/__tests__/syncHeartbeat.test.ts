import { startSyncHeartbeat } from '../syncHeartbeat';

describe('startSyncHeartbeat', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('revalidates every interval and stops when disposed', () => {
    let t = 0;
    const revalidate = jest.fn();
    const onWake = jest.fn();
    const stop = startSyncHeartbeat({ intervalMs: 60_000, now: () => t, revalidate, onWake });
    t += 60_000;
    jest.advanceTimersByTime(60_000);
    t += 60_000;
    jest.advanceTimersByTime(60_000);
    expect(revalidate).toHaveBeenCalledTimes(2);
    expect(onWake).not.toHaveBeenCalled();
    stop();
    jest.advanceTimersByTime(120_000);
    expect(revalidate).toHaveBeenCalledTimes(2);
  });

  it('treats a late tick as a wake from sleep and recycles before revalidating', () => {
    let t = 0;
    const calls: string[] = [];
    startSyncHeartbeat({
      intervalMs: 60_000,
      now: () => t,
      revalidate: () => calls.push('revalidate'),
      onWake: () => calls.push('wake'),
    });
    t += 2 * 60 * 60_000; // the lid was closed for two hours
    jest.advanceTimersByTime(60_000);
    expect(calls).toEqual(['wake', 'revalidate']);
  });
});
