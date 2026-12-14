import * as Device from 'expo-device';

// True when the iPhone build runs on an Apple-silicon Mac ("Designed for
// iPhone"). expo-device reports DESKTOP there (ProcessInfo.isiOSAppOnMac).
// Screen security must stay off on a Mac: expo-screen-capture hides the UI
// inside a secure text field's layer, which macOS draws as a solid black
// window, and the app-switcher cover would blank the window every time it
// loses focus. A Mac has no app-switcher snapshot to protect.
export function runsOnMac(): boolean {
  try {
    return Device.deviceType === Device.DeviceType.DESKTOP;
  } catch {
    return false;
  }
}
