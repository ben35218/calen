import { Platform, useWindowDimensions } from 'react-native';
import { runsOnMac } from './runsOnMac';

// The desktop calendar (sidebar + Day/Week/Month/Year + inspector, modeled on
// Apple Calendar for macOS) takes over CalendarHome when the window is wide
// enough: always on a Mac, and on an iPad in a wide window. iPhones never get
// it — the build is portrait-only and no iPhone is this wide.
export const DESKTOP_MIN_WIDTH = 900;

export function isDesktopWidth(width: number, opts: { isPad: boolean; mac: boolean }): boolean {
  return (opts.isPad || opts.mac) && width >= DESKTOP_MIN_WIDTH;
}

export function useDesktopLayout(): boolean {
  const { width } = useWindowDimensions();
  if (Platform.OS !== 'ios') return false;
  return isDesktopWidth(width, { isPad: Platform.isPad === true, mac: runsOnMac() });
}
