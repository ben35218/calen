import React, { useMemo, useState } from 'react';
import { View, StyleSheet, Pressable, TouchableOpacity } from 'react-native';
import { FixedText } from '../../../components/Text';
import { useNavigation } from '@react-navigation/native';
import { colors } from '../../../theme';
import { tintedChip } from '../../../lib/color';
import { ContextMenu } from '../../../../modules/calen-desktop';
import { DayNav, openAllDayItem } from '../dayview/dayNav';
import { eventMenuItems, monthGridDates, parseYmd, timeLabelShort } from './desktopCalendar';
import { useDesktopCalendar } from './DesktopCalendarContext';
import { useDesktopDays } from './useDesktopDays';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const LINE_H = 18;
const HEAD_H = 26;

const dayMenu = [
  { id: 'new', title: 'New Event', systemImage: 'plus' },
  { id: 'day', title: 'Go to Day', systemImage: 'calendar' },
];

// The desktop Month page: a fixed 6-week grid that fills the window (Apple
// Calendar's macOS month), paged by the toolbar instead of scrolled. Each day
// lists its all-day items, then timed events with their start time, and
// folds the rest into "N more" (which opens that day).
export default function MonthView({ date, today, onSelectDate }: { date: string; today: string; onSelectDate: (d: string) => void }) {
  const navigation = useNavigation<DayNav>();
  const desk = useDesktopCalendar();
  const dates = useMemo(() => monthGridDates(date), [date]);
  const { days } = useDesktopDays(dates);
  const month = parseYmd(date).getMonth();
  const [gridH, setGridH] = useState(0);
  const rowH = gridH / 6;
  const maxLines = Math.max(1, Math.floor((rowH - HEAD_H - 4) / LINE_H));

  return (
    <View style={styles.wrap}>
      <View style={styles.headRow}>
        {WEEKDAYS.map((w) => (
          <FixedText key={w} style={styles.head}>{w}</FixedText>
        ))}
      </View>
      <View testID="month-grid" style={styles.grid} onLayout={(e) => setGridH(e.nativeEvent.layout.height)}>
        {gridH > 0
          ? [0, 1, 2, 3, 4, 5].map((w) => (
              <View key={w} style={[styles.week, { height: rowH }]}>
                {dates.slice(w * 7, w * 7 + 7).map((d, i) => {
                  const day = days[d] ?? { allDay: [], timed: [] };
                  const outside = parseYmd(d).getMonth() !== month;
                  const lines = [
                    ...day.allDay.map((a) => ({ kind: 'allDay' as const, a })),
                    ...day.timed.map((t) => ({ kind: 'timed' as const, t })),
                  ];
                  const fits = lines.length > maxLines ? maxLines - 1 : maxLines;
                  const shown = lines.slice(0, fits);
                  const more = lines.length - shown.length;
                  const isToday = d === today;
                  return (
                    <ContextMenu
                      key={d}
                      style={[styles.cell, i > 0 && styles.cellDivider, d === date && styles.cellSel]}
                      items={dayMenu}
                      onSelect={(id) => (id === 'new' ? desk?.createEvent(d) : desk?.openDay(d))}
                    >
                      <Pressable style={styles.cellPress} onPress={() => onSelectDate(d)}>
                        <View style={styles.cellHead}>
                          <TouchableOpacity onPress={() => desk?.openDay(d)} accessibilityLabel={`Open ${parseYmd(d).toDateString()}`}>
                            <View style={[styles.numWrap, isToday && styles.numToday]}>
                              <FixedText style={[styles.num, outside && styles.outside, isToday && styles.numTodayText]}>
                                {parseYmd(d).getDate()}
                              </FixedText>
                            </View>
                          </TouchableOpacity>
                        </View>
                        {shown.map((l) =>
                          l.kind === 'allDay' ? (
                            <TouchableOpacity
                              key={l.a.key}
                              activeOpacity={0.7}
                              onPress={() =>
                                l.a.kind === 'event' && l.a.id
                                  ? desk?.selectEvent(l.a.id, d)
                                  : openAllDayItem(navigation, l.a, d)
                              }
                              style={[
                                styles.allDay,
                                { backgroundColor: tintedChip(l.a.color, 0.3).fill },
                                l.a.kind === 'event' && l.a.id === desk?.selectedEventId && styles.selected,
                              ]}
                            >
                              <FixedText numberOfLines={1} style={[styles.allDayText, { color: tintedChip(l.a.color, 0.3).label }, l.a.strike && styles.strike]}>
                                {l.a.title}
                              </FixedText>
                            </TouchableOpacity>
                          ) : (
                            <ContextMenu
                              key={l.t.key}
                              items={eventMenuItems}
                              onSelect={(id) => desk?.menuAction(id, l.t.eventId, d)}
                            >
                              <TouchableOpacity
                                activeOpacity={0.7}
                                onPress={() => desk?.selectEvent(l.t.eventId, d)}
                                style={[styles.timed, l.t.eventId === desk?.selectedEventId && styles.selected, l.t.faded && styles.faded]}
                              >
                                <View style={[styles.dot, { backgroundColor: l.t.color }]} />
                                <FixedText numberOfLines={1} style={[styles.timedText, l.t.strike && styles.strike]}>
                                  {l.t.title}
                                </FixedText>
                                <FixedText style={styles.time}>{timeLabelShort(l.t.startMin)}</FixedText>
                              </TouchableOpacity>
                            </ContextMenu>
                          )
                        )}
                        {more > 0 ? (
                          <TouchableOpacity onPress={() => desk?.openDay(d)}>
                            <FixedText style={styles.more}>{more} more</FixedText>
                          </TouchableOpacity>
                        ) : null}
                      </Pressable>
                    </ContextMenu>
                  );
                })}
              </View>
            ))
          : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: colors.background },
  headRow: { flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  head: { flex: 1, textAlign: 'right', paddingRight: 8, paddingVertical: 6, fontSize: 12, fontWeight: '600', color: colors.textMuted },
  grid: { flex: 1 },
  week: { flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  cell: { flex: 1, overflow: 'hidden' },
  cellPress: { flex: 1, paddingHorizontal: 3 },
  cellDivider: { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: colors.border },
  cellSel: { backgroundColor: 'rgba(255,255,255,0.03)' },
  cellHead: { height: HEAD_H, alignItems: 'flex-end', justifyContent: 'center' },
  numWrap: { minWidth: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  numToday: { backgroundColor: colors.error },
  num: { fontSize: 13, color: colors.text },
  numTodayText: { color: '#fff', fontWeight: '700' },
  outside: { color: colors.textMuted, opacity: 0.5 },
  allDay: { height: LINE_H - 2, borderRadius: 4, paddingHorizontal: 5, justifyContent: 'center', marginBottom: 2 },
  allDayText: { fontSize: 11, fontWeight: '600' },
  timed: { height: LINE_H, flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 3, borderRadius: 4 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  timedText: { flex: 1, fontSize: 11, color: colors.text },
  time: { fontSize: 10, color: colors.textMuted },
  more: { fontSize: 11, color: colors.textMuted, paddingHorizontal: 5, paddingTop: 1 },
  selected: { backgroundColor: 'rgba(79,157,245,0.35)' },
  faded: { opacity: 0.5 },
  strike: { textDecorationLine: 'line-through' },
});
