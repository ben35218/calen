import React, { useMemo } from 'react';
import { View, StyleSheet, Pressable } from 'react-native';
import { FixedText } from '../../../components/Text';
import { colors } from '../../../theme';
import { withAlpha } from '../../../lib/color';
import { monthGridDates, monthName, parseYmd } from './desktopCalendar';

const LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

// A small month of day numbers — the sidebar's date picker and each month of
// the Year page. `busy` (0–1 per date) shades days that hold items, Apple's
// Year-view heat; `selected` rings the day the main view is on.
export default function MiniMonth({
  month,
  selected,
  today,
  busy,
  onPressDay,
  title = true,
  cell = 24,
}: {
  month: string; // any date inside the month
  selected?: string | null;
  today: string;
  busy?: Record<string, number>;
  onPressDay: (date: string) => void;
  title?: boolean;
  cell?: number;
}) {
  const dates = useMemo(() => monthGridDates(month), [month]);
  const m = parseYmd(month).getMonth();
  return (
    <View>
      {title ? (
        <FixedText style={styles.title}>{monthName(m)}</FixedText>
      ) : null}
      <View style={styles.row}>
        {LETTERS.map((l, i) => (
          <FixedText key={i} style={[styles.letter, { width: cell }]}>{l}</FixedText>
        ))}
      </View>
      {[0, 1, 2, 3, 4, 5].map((w) => (
        <View key={w} style={styles.row}>
          {dates.slice(w * 7, w * 7 + 7).map((d) => {
            const outside = parseYmd(d).getMonth() !== m;
            const isToday = d === today;
            const isSel = d === selected && !outside;
            const heat = !outside && busy ? busy[d] ?? 0 : 0;
            return (
              <Pressable
                key={d}
                onPress={() => onPressDay(d)}
                accessibilityLabel={parseYmd(d).toDateString()}
                style={[
                  styles.day,
                  { width: cell, height: cell, borderRadius: cell / 2 },
                  heat > 0 && { backgroundColor: withAlpha(colors.primary, 0.15 + heat * 0.45) },
                  isSel && styles.sel,
                  isToday && styles.today,
                ]}
              >
                <FixedText
                  style={[
                    styles.num,
                    outside && styles.outside,
                    isToday && styles.todayText,
                  ]}
                >
                  {parseYmd(d).getDate()}
                </FixedText>
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 14, fontWeight: '700', color: colors.text, marginBottom: 4, marginLeft: 4 },
  row: { flexDirection: 'row' },
  letter: { textAlign: 'center', fontSize: 10, fontWeight: '600', color: colors.textMuted, marginBottom: 2 },
  day: { alignItems: 'center', justifyContent: 'center' },
  num: { fontSize: 11, color: colors.text },
  outside: { color: colors.textMuted, opacity: 0.4 },
  sel: { borderWidth: 1, borderColor: colors.textMuted },
  today: { backgroundColor: colors.error },
  todayText: { color: '#fff', fontWeight: '700' },
});
