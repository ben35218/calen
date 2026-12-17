import { StyleSheet } from 'react-native';
import { colors } from '../../../theme';
import { authStyles } from '../authStyles';

// Launch → sign-in must read as one field: the native launch screen, the
// pre-auth screens and the Android icon background all paint the brand
// near-black (auth-identity.md "Launch & pre-auth look").
const appJson = require('../../../../app.json');

describe('brand surface', () => {
  it('pre-auth screens paint colors.brand', () => {
    expect(StyleSheet.flatten(authStyles.container).backgroundColor).toBe(colors.brand);
  });

  it('launch screen and Android icon background match colors.brand', () => {
    const splash = appJson.expo.plugins.find(
      (p: unknown) => Array.isArray(p) && p[0] === 'expo-splash-screen',
    );
    expect(splash[1].backgroundColor.toUpperCase()).toBe(colors.brand.toUpperCase());
    expect(appJson.expo.android.adaptiveIcon.backgroundColor.toUpperCase()).toBe(colors.brand.toUpperCase());
  });
});
