import React from 'react';
import { View, StyleSheet, ScrollView, TouchableOpacity } from 'react-native';
import { Text, FixedText } from '../../../components/Text';
import { Ionicons } from '@expo/vector-icons';
import { colors, spacing } from '../../../theme';
import { useCalendarColors, useCalendarVisibility } from '../../../lib/calendarPrefs';
import { useCalendarGroups } from '../../../hooks/useCalendarGroups';
import MiniMonth from './MiniMonth';
import { addMonthsYmd, monthName, parseYmd } from './desktopCalendar';

export const SIDEBAR_W = 240;

// The desktop sidebar (Apple Calendar's left column): a mini month to jump
// to any date, then every calendar grouped as on the Calendars screen with a
// checkbox that shows or hides it. "Manage" opens the full Calendars screen
// (add, edit, share, archive).
export default function Sidebar({
  date,
  today,
  onSelectDate,
  onManage,
  miniMonth,
  onMiniMonth,
}: {
  date: string;
  today: string;
  onSelectDate: (d: string) => void;
  onManage: () => void;
  miniMonth: string;
  onMiniMonth: (d: string) => void;
}) {
  const { visibility, setVisible } = useCalendarVisibility();
  const { colors: calColors } = useCalendarColors();
  const { groups } = useCalendarGroups();
  const m = parseYmd(miniMonth);

  return (
    <View style={styles.side}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.miniHead}>
          <FixedText style={styles.miniTitle}>
            {monthName(m.getMonth())} {m.getFullYear()}
          </FixedText>
          <TouchableOpacity onPress={() => onMiniMonth(addMonthsYmd(miniMonth, -1))} accessibilityLabel="Previous month" style={styles.chev}>
            <Ionicons name="chevron-back" size={16} color={colors.textMuted} />
          </TouchableOpacity>
          <TouchableOpacity onPress={() => onMiniMonth(addMonthsYmd(miniMonth, 1))} accessibilityLabel="Next month" style={styles.chev}>
            <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
          </TouchableOpacity>
        </View>
        <MiniMonth month={miniMonth} selected={date} today={today} onPressDay={onSelectDate} title={false} cell={30} />

        {groups.map((g) =>
          g.items.length ? (
            <View key={g.key} style={styles.group}>
              <FixedText style={styles.groupLabel}>{g.label}</FixedText>
              {g.items.map((item) => {
                const on = visibility[item.id] !== false;
                const tint = item.kind === 'default' ? calColors[item.id] ?? item.cal.color : item.cal.color;
                return (
                  <TouchableOpacity
                    key={item.id}
                    style={styles.calRow}
                    onPress={() => setVisible(item.id, !on)}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: on }}
                    accessibilityLabel={`${item.cal.name} calendar`}
                  >
                    <View style={[styles.box, { borderColor: tint }, on && { backgroundColor: tint }]}>
                      {on ? <Ionicons name="checkmark" size={12} color="#fff" /> : null}
                    </View>
                    <Text numberOfLines={1} style={styles.calName}>{item.cal.name}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          ) : null
        )}

        <TouchableOpacity style={styles.manage} onPress={onManage} accessibilityRole="button">
          <Ionicons name="settings-outline" size={15} color={colors.textMuted} />
          <Text style={styles.manageText}>Manage Calendars</Text>
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  side: {
    width: SIDEBAR_W,
    backgroundColor: colors.surface,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderRightColor: colors.border,
  },
  content: { padding: spacing.md, paddingBottom: spacing.xl },
  miniHead: { flexDirection: 'row', alignItems: 'center', marginBottom: spacing.sm },
  miniTitle: { flex: 1, fontSize: 14, fontWeight: '700', color: colors.text },
  chev: { padding: 4 },
  group: { marginTop: spacing.lg },
  groupLabel: { fontSize: 11, fontWeight: '700', color: colors.textMuted, marginBottom: spacing.xs, letterSpacing: 0.5 },
  calRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 5 },
  box: { width: 16, height: 16, borderRadius: 4, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  calName: { flex: 1, fontSize: 13, color: colors.text },
  manage: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: spacing.lg, paddingVertical: spacing.xs },
  manageText: { fontSize: 13, color: colors.textMuted },
});
