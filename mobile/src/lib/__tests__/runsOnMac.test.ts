let mockType = 1;
jest.mock('expo-device', () => ({
  get deviceType() { return mockType; },
  DeviceType: { UNKNOWN: 0, PHONE: 1, TABLET: 2, DESKTOP: 3, TV: 4 },
}));

import { runsOnMac } from '../runsOnMac';

describe('runsOnMac', () => {
  it('is false on a phone', () => {
    mockType = 1;
    expect(runsOnMac()).toBe(false);
  });
  it('is true when the iPhone build runs on a Mac (DESKTOP)', () => {
    mockType = 3;
    expect(runsOnMac()).toBe(true);
  });
});
