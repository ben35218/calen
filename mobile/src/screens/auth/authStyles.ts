import { StyleSheet, Platform } from 'react-native';
import { colors, spacing } from '../../theme';

// Shared look for the pre-auth screens (Login / Register / Forgot password).
// They sit on the brand near-black (`colors.brand`, the launch screen's color, so
// launch → sign-in reads as one field), with text, links, and inputs in
// white/translucent-white rather than the app's dark-theme tokens.
export const authStyles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.brand },
  inner: { flex: 1, justifyContent: 'center', padding: spacing.lg },
  header: { alignItems: 'center', marginBottom: spacing.xl },
  title: { fontSize: 24, fontWeight: '700', color: '#fff', marginTop: spacing.sm },
  subtitle: { fontSize: 14, color: 'rgba(255,255,255,0.8)', marginTop: 4, textAlign: 'center' },
  error: { color: '#fff', marginBottom: spacing.md, textAlign: 'center', fontWeight: '600' },
  footer: { flexDirection: 'row', justifyContent: 'center', marginTop: spacing.lg },
  footerText: { color: 'rgba(255,255,255,0.8)' },
  link: { color: '#fff', fontWeight: '600' },
  inputLabel: { color: '#fff' },
  inputField: {
    backgroundColor: 'rgba(255,255,255,0.15)',
    borderColor: 'rgba(255,255,255,0.4)',
    color: '#fff',
  },
});

// Common props for an <Input> on the near-black auth background. The clear ✕
// is tinted the same translucent white as the placeholder so it matches the
// field's other light-on-dark chrome.
export const authInputProps = {
  labelStyle: authStyles.inputLabel,
  style: authStyles.inputField,
  placeholderTextColor: 'rgba(255,255,255,0.6)',
  clearColor: 'rgba(255,255,255,0.55)',
} as const;

// The primary CTA is the one spot of blue on the near-black background, so it
// takes the full app-primary fill; ghost buttons get a white outline + label.
export const AUTH_PRIMARY_BTN_COLOR = colors.primary;
export const AUTH_GHOST_BTN_COLOR = '#fff';

// `Platform` re-exported so screens can keep a single import for the shared
// KeyboardAvoidingView behaviour.
export const keyboardBehavior = Platform.OS === 'ios' ? 'padding' : undefined;
