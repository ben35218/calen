// Passkey ceremony errors, kept free of native imports so pure modules
// (and their tests) can use them.
//
// react-native-passkeys refuses every ceremony with a raw native
// "BiometricException: Biometrics must be enabled" whenever the app can't use
// Face ID / Touch ID — not set up on the phone, switched off for Calen in
// Settings, or locked out after failed tries. Translate that into steps the
// person can follow (auth-identity.md "Passkey" — biometrics-off message).
export const BIOMETRICS_OFF_MESSAGE =
  'Calen can’t use Face ID on this iPhone right now, and passkeys need it.\n\n' +
  'Open Settings › Calen and turn on Face ID. If Face ID isn’t set up yet, ' +
  'go to Settings › Face ID & Passcode first. Then try again.';

export class PasskeyBiometricsOffError extends Error {
  readonly code = 'BIOMETRICS_OFF';
  constructor() {
    super(BIOMETRICS_OFF_MESSAGE);
    this.name = 'PasskeyBiometricsOffError';
  }
}

export function isBiometricsOffError(e: unknown): boolean {
  if (e instanceof PasskeyBiometricsOffError) return true;
  const msg = String((e as any)?.message ?? '');
  return /BiometricException|Biometrics must be enabled/i.test(msg);
}
