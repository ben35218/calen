import React, { useMemo } from 'react';
import { View, StyleSheet, StyleProp, ViewStyle } from 'react-native';
import { Text } from './Text';
import { Hint, Select, SwitchRow } from './ui';
import { form as formStyles } from './formStyles';
import { EVENT_CALENDAR_TYPES } from '../lib/calendar';
import { useCustomCalendars, useDeletedDefaultCalendars } from '../lib/calendarPrefs';
import { useWildrootShare } from '../lib/wildroot';
import { colors, spacing } from '../theme';

// "Share with Wildroot" (spec: features/calendar.md — Wildroot), on the
// Calendars screen: one switch + one calendar picker + one privacy line. The
// picker offers the calendars an event can be added to — a Wildroot link's
// New Event defaults to the same one. iOS only (the caller gates it).
export default function WildrootShareCard({ style }: { style?: StyleProp<ViewStyle> }) {
  const { share, setShare } = useWildrootShare();
  const { calendars: customCalendars } = useCustomCalendars();
  const { deletedIds: deletedDefaults } = useDeletedDefaultCalendars();
  const options = useMemo(
    () => [
      ...EVENT_CALENDAR_TYPES.filter((o) => !deletedDefaults.includes(o.value)),
      ...customCalendars
        .filter((c) => !c.feedUrl && !c.holiday)
        .map((c) => ({ label: c.name, value: c.id })),
    ],
    [customCalendars, deletedDefaults],
  );

  const toggle = (on: boolean) => {
    // First switch-on picks a calendar named "Kids" if there is one, else the
    // first on offer — changeable right below.
    const kept = options.some((o) => o.value === share.calendarId) ? share.calendarId : null;
    const calendarId =
      kept ?? options.find((o) => /^kids$/i.test(o.label.trim()))?.value ?? options[0]?.value ?? null;
    void setShare({ enabled: on, calendarId: on ? calendarId : share.calendarId });
  };

  return (
    <View style={style}>
      <Text style={styles.label}>WILDROOT</Text>
      <View style={formStyles.groupCard}>
        <View style={formStyles.groupPad}>
          <SwitchRow label="Share with Wildroot" value={share.enabled} onValueChange={toggle} />
        </View>
        {share.enabled ? (
          <>
            <View style={formStyles.cardDivider} />
            <Select
              inlineLabel="Calendar"
              value={share.calendarId}
              options={options}
              placeholder="Choose"
              onChange={(v) => {
                if (v) void setShare({ enabled: true, calendarId: String(v) });
              }}
              containerStyle={formStyles.dtFieldWrap}
              fieldStyle={formStyles.rowField}
              valueStyle={formStyles.dtValue}
              chevronIcon="chevron-expand"
            />
          </>
        ) : null}
      </View>
      <Hint>Events from that calendar are shared with Wildroot on this phone only.</Hint>
    </View>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: 11, fontWeight: '700', color: colors.textMuted, letterSpacing: 1, marginBottom: spacing.sm },
});
