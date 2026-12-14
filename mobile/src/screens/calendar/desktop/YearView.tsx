import React, { useMemo } from 'react';
import { View, StyleSheet, ScrollView, useWindowDimensions } from 'react-native';
import { colors, spacing } from '../../../theme';
import MiniMonth from './MiniMonth';
import { addDaysYmd, parseYmd, toYmd } from './desktopCalendar';
import { useDesktopDays } from './useDesktopDays';

// The desktop Year page: twelve months, days shaded by how much they hold
// (Apple's year heat map). Clicking a day opens it in Day view.
export default function YearView({
  date,
  today,
  width,
  onOpenDay,
}: {
  date: string;
  today: string;
  width: number;
  onOpenDay: (d: string) => void;
}) {
  const year = parseYmd(date).getFullYear();
  const dates = useMemo(() => {
    const out: string[] = [];
    let d = toYmd(new Date(year, 0, 1, 12));
    const end = toYmd(new Date(year, 11, 31, 12));
    while (d <= end) {
      out.push(d);
      d = addDaysYmd(d, 1);
    }
    return out;
  }, [year]);
  const { days } = useDesktopDays(dates);
  const busy = useMemo(() => {
    const out: Record<string, number> = {};
    for (const d of dates) {
      const n = (days[d]?.allDay.length ?? 0) + (days[d]?.timed.length ?? 0);
      if (n) out[d] = Math.min(1, n / 5);
    }
    return out;
  }, [dates, days]);

  const { width: winW } = useWindowDimensions();
  const avail = width || winW;
  const perRow = avail > 1100 ? 4 : 3;
  const cell = Math.max(18, Math.min(30, Math.floor((avail - spacing.lg * (perRow + 1)) / perRow / 7)));

  return (
    <ScrollView contentContainerStyle={styles.wrap}>
      {Array.from({ length: 12 }, (_, m) => (
        <View key={m} style={[styles.month, { width: cell * 7 }]}>
          <MiniMonth
            month={toYmd(new Date(year, m, 1, 12))}
            today={today}
            selected={date}
            busy={busy}
            onPressDay={onOpenDay}
            cell={cell}
          />
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-evenly',
    padding: spacing.lg,
    rowGap: spacing.lg,
    backgroundColor: colors.background,
  },
  month: {},
});
