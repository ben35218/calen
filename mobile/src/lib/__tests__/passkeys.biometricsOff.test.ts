import {
  createPasskeyWithPrf,
  getPrfForCredentials,
  isBiometricsOffError,
  PasskeyBiometricsOffError,
  BIOMETRICS_OFF_MESSAGE,
} from '../passkeys';

// auth-identity.md "Passkey" — biometrics-off message: react-native-passkeys
// refuses with a raw native BiometricException when the app can't use Face ID;
// the ceremony layer must rethrow it as steps the person can follow.

const NATIVE_MSG =
  "FunctionCallException: Calling the 'create' function has failed → Caused by: BiometricException: Biometrics must be enabled";

const mockCreate = jest.fn();
const mockGet = jest.fn();
jest.mock('react-native-passkeys', () => ({
  isSupported: () => true,
  create: (req: unknown) => mockCreate(req),
  get: (req: unknown) => mockGet(req),
}));
jest.mock('@household/crypto/adapters/native', () => ({
  loadHouseholdCrypto: async () => ({ b64: () => 'c', randomBytes: () => new Uint8Array(32) }),
}));
jest.mock('../../api', () => ({
  authApi: { passkeyRegisterOptions: async () => ({ data: {} }), passkeyRegister: jest.fn() },
}));
jest.mock('../../config', () => ({ PASSKEY_RP_ID: 'calen.test' }));

it('create: rethrows the native biometrics refusal as the friendly error', async () => {
  mockCreate.mockRejectedValueOnce(new Error(NATIVE_MSG));
  await expect(createPasskeyWithPrf({ prfSalt: 's' })).rejects.toBeInstanceOf(PasskeyBiometricsOffError);
});

it('get: same translation on assertions', async () => {
  mockGet.mockRejectedValueOnce(new Error(NATIVE_MSG));
  await expect(getPrfForCredentials([{ credentialId: 'a', prfSalt: 's' }])).rejects.toThrow(BIOMETRICS_OFF_MESSAGE);
});

it('leaves other failures untouched', async () => {
  mockCreate.mockRejectedValueOnce(new Error('The operation couldn’t be completed'));
  await expect(createPasskeyWithPrf({ prfSalt: 's' })).rejects.toThrow('The operation couldn’t be completed');
});

it('recognizes the raw and wrapped forms', () => {
  expect(isBiometricsOffError(new Error(NATIVE_MSG))).toBe(true);
  expect(isBiometricsOffError(new PasskeyBiometricsOffError())).toBe(true);
  expect(isBiometricsOffError(new Error('cancelled'))).toBe(false);
  expect(isBiometricsOffError(null)).toBe(false);
});
