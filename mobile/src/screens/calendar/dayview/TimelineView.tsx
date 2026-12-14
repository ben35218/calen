import React, { forwardRef, useCallback, useImperativeHandle, useMemo, useRef } from 'react';
import { View, StyleSheet, Animated, useWindowDimensions } from 'react-native';
import { Text } from '../../../components/Text';
import { useQuery } from '@tanstack/react-query';
import { loadCalendarData } from '../../../lib/calendarData';
import { loadCalendarForecast } from '../../../lib/weatherSource';
import { itemsForDate, visibleDayItems, ymd } from '../../../lib/calendar';
import { getHolidays } from '../../../lib/holidays';
import { useCalendarVisibility, useHolidayCalendars, holidayEnabledIds, useCalendarColors } from '../../../lib/calendarPrefs';
import { useCallEventStatus } from '../../../lib/callStatus';
import { useHorizontalSwipe } from '../../../lib/useHorizontalSwipe';
import { colors, spacing } from '../../../theme';
import { TodayHandle } from '../todayHandle';
import WeekStrip from './WeekStrip';
import AllDayRow from './AllDayRow';
import TimelineGrid from './TimelineGrid';
import { DayLayout, GUTTER, RailMark, addDays, colHeaderLabel, normalizeDay, packLanes, railMarks, singleDayTitle } from './dayViewLayout';

// Fetch a tight window around the anchor so the aggregate is cheap (carried
// over from the old day screen).
function windowFor(dateStr: string) {
  const d = new Date(dateStr + 'T12:00:00');
  const from = new Date(d);
  from.setDate(from.getDate() - 7);
  const to = new Date(d);
  to.setDate(to.getDate() + 7);
  return { from: from.toISOString(), to: to.toISOString() };
}

// The hour-grid day view (Apple's Single Day / Multi Day): week strip, date
// header(s), all-day lane, and the scrollable grid. Single and Multi are the
// same component — `dayCount` just widens the window — so the grid's scroll
// offset survives the mode switch. Horizontal swipes page by the visible day
// count; only the pane below the week strip slides.
const TimelineView = forwardRef<
  TodayHandle,
  {
    anchor: string;
    // 1 / 2 on the phone (Single / Multi Day); 7 is the desktop Week view,
    // anchored on the week's first day.
    dayCount: 1 | 2 | 7;
    onChangeAnchor: (date: string) => void;
    // The desktop shell has its own toolbar + sidebar mini-month, so it drops
    // the week strip and the single-day title row.
    desktop?: boolean;
  }
>(function TimelineView({ anchor, dayCount, onChangeAnchor, desktop = false }, ref) {
  const { visibility } = useCalendarVisibility();
  const { calendars: holidayCals } = useHolidayCalendars();
  const { colors: calColors } = useCalendarColors();
  const callStatus = useCallEventStatus();

  const gridRef = useRef<TodayHandle>(null);
  useImperativeHandle(ref, () => ({
    scrollToToday: (animated = true) => gridRef.current?.scrollToToday(animated),
  }));

  const dates = useMemo(
    () => Array.from({ length: dayCount }, (_, i) => addDays(anchor, i)),
    [anchor, dayCount]
  );
  const todayStr = ymd(new Date());
  const todayCol = dates.indexOf(todayStr);

  const range = useMemo(() => windowFor(anchor), [anchor]);
  const calQ = useQuery({
    queryKey: ['calendar', range.from, range.to],
    // background sync: paint from the replica; the server pull revalidates behind it.
    queryFn: async () => loadCalendarData({ ...range, sync: 'background' }),
    // Keep the previous window on screen while the next loads, so day swipes
    // aren't interrupted by a spinner.
    placeholderData: (prev) => prev,
  });

  // The hourly weather rail follows the Weather calendar's visibility toggle
  // (same gate as the month grid's forecast strip) and the passive forecast
  // source — never prompts for location from here. Trip-aware: a day inside a
  // booked trip's dates rails the destination's hours instead of home's.
  const weatherOn = visibility.weather !== false;
  const weatherQ = useQuery({
    queryKey: ['weather', 'current'],
    queryFn: () => loadCalendarForecast(),
    enabled: weatherOn,
  });
  const wxByDate: RailMark[][] = useMemo(
    () =>
      dates.map((d) =>
        weatherOn ? railMarks(weatherQ.data?.forecast?.find((f) => f.date === d)?.hours) : []
      ),
    [dates, weatherOn, weatherQ.data]
  );

  const holidaysByDate = useMemo(() => {
    const from = new Date(dates[0] + 'T12:00:00');
    const to = new Date(dates[dates.length - 1] + 'T12:00:00');
    const out: Record<string, { id: string; name: string; color: string }[]> = {};
    for (const d of dates) out[d] = [];
    for (const cal of holidayCals) {
      if (visibility[cal.id] === false) continue;
      const color = calColors[cal.id] ?? cal.color;
      for (const h of getHolidays(cal.country, from, to, holidayEnabledIds(cal))) {
        if (out[h.date]) out[h.date].push({ id: `${cal.id}-${h.id}`, name: h.name, color });
      }
    }
    return out;
  }, [dates, holidayCals, visibility, calColors]);

  const layouts: DayLayout[] = useMemo(() => {
    const status = callStatus;
    const visible = (id: string) => visibility[id] !== false;
    return dates.map((d) => {
      // Hidden calendars drop out here, so a toggled-off calendar puts nothing
      // on the hour grid or in the all-day lane.
      const items = visibleDayItems(itemsForDate(calQ.data, d), visible);
      const { allDay, timed } = normalizeDay(items, holidaysByDate[d] ?? [], d, calColors, status);
      return { allDay, blocks: packLanes(timed) };
    });
  }, [dates, calQ.data, holidaysByDate, calColors, callStatus, visibility]);

  // Directional slide between day windows, ported from the old day screen:
  // slide out in the swipe direction, swap the anchor, slide back in.
  const tx = useRef(new Animated.Value(0)).current;
  // Live width: on a Mac (or iPad) the window resizes under the screen.
  const { width: screenW } = useWindowDimensions();
  const animating = useRef(false);
  const shiftDays = useCallback(
    (delta: number) => {
      if (animating.current) return;
      animating.current = true;
      const out = delta > 0 ? -screenW : screenW;
      Animated.timing(tx, { toValue: out, duration: 160, useNativeDriver: true }).start(() => {
        onChangeAnchor(addDays(anchor, delta));
        tx.setValue(-out);
        Animated.timing(tx, { toValue: 0, duration: 160, useNativeDriver: true }).start(() => {
          animating.current = false;
        });
      });
    },
    [tx, anchor, onChangeAnchor, screenW]
  );
  const swipe = useHorizontalSwipe({
    onSwipeLeft: () => shiftDays(dayCount),
    onSwipeRight: () => shiftDays(-dayCount),
  });

  return (
    <View style={styles.view}>
      {desktop ? null : <WeekStrip anchor={anchor} dayCount={dayCount === 7 ? 2 : dayCount} onSelectDate={onChangeAnchor} />}
      <Animated.View style={[styles.pane, { transform: [{ translateX: tx }] }]} {...swipe}>
        {dayCount === 1 && !desktop ? (
          <View style={styles.titleRow}>
            <Text style={[styles.title, anchor === todayStr && styles.titleToday]}>{singleDayTitle(anchor)}</Text>
          </View>
        ) : (
          <View style={styles.colHeads}>
            <View style={{ width: GUTTER }} />
            {dates.map((d) => (
              <Text key={d} style={[styles.colHead, d === todayStr && styles.titleToday]}>
                {desktop && dayCount === 1 ? singleDayTitle(d) : colHeaderLabel(d)}
              </Text>
            ))}
          </View>
        )}
        <AllDayRow days={dates.map((d, i) => ({ date: d, items: layouts[i].allDay }))} />
        <TimelineGrid
          ref={gridRef}
          dates={dates}
          blocksByDate={layouts.map((l) => l.blocks)}
          wxByDate={wxByDate}
          todayCol={todayCol >= 0 ? todayCol : null}
          dataReady={calQ.data !== undefined}
        />
      </Animated.View>
    </View>
  );
});

export default TimelineView;

const styles = StyleSheet.create({
  view: { flex: 1, backgroundColor: colors.background },
  pane: { flex: 1, backgroundColor: colors.background },
  titleRow: {
    paddingVertical: spacing.sm,
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  title: { fontSize: 16, fontWeight: '700', color: colors.text },
  titleToday: { color: colors.primary },
  colHeads: {
    flexDirection: 'row',
    paddingVertical: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  colHead: { flex: 1, textAlign: 'center', fontSize: 15, fontWeight: '700', color: colors.text },
});
