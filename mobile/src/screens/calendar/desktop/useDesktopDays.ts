import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { loadCalendarData } from '../../../lib/calendarData';
import { itemsForDate, visibleDayItems } from '../../../lib/calendar';
import { getHolidays } from '../../../lib/holidays';
import { useCalendarVisibility, useHolidayCalendars, holidayEnabledIds, useCalendarColors } from '../../../lib/calendarPrefs';
import { useCallEventStatus } from '../../../lib/callStatus';
import { AllDayItem, TimedBlock, normalizeDay } from '../dayview/dayViewLayout';
import { parseYmd } from './desktopCalendar';

export type DesktopDay = { allDay: AllDayItem[]; timed: TimedBlock[] };

// Each date's items for the Month / Year pages — the same pipeline as the day
// view (visibility filter, holiday calendars, calendar colors, call status),
// loaded for the whole page in one replica-first query.
export function useDesktopDays(dates: string[]): { days: Record<string, DesktopDay>; ready: boolean } {
  const { visibility } = useCalendarVisibility();
  const { calendars: holidayCals } = useHolidayCalendars();
  const { colors: calColors } = useCalendarColors();
  const callStatus = useCallEventStatus();

  const first = dates[0];
  const last = dates[dates.length - 1];
  const range = useMemo(() => {
    const from = parseYmd(first);
    from.setHours(0, 0, 0, 0);
    const to = parseYmd(last);
    to.setHours(23, 59, 59, 999);
    return { from: from.toISOString(), to: to.toISOString() };
  }, [first, last]);

  const calQ = useQuery({
    queryKey: ['calendar', range.from, range.to],
    queryFn: async () => loadCalendarData({ ...range, sync: 'background' }),
    placeholderData: (prev) => prev,
  });

  const days = useMemo(() => {
    const holidays: Record<string, { id: string; name: string; color: string }[]> = {};
    for (const d of dates) holidays[d] = [];
    for (const cal of holidayCals) {
      if (visibility[cal.id] === false) continue;
      const color = calColors[cal.id] ?? cal.color;
      for (const h of getHolidays(cal.country, parseYmd(first), parseYmd(last), holidayEnabledIds(cal))) {
        if (holidays[h.date]) holidays[h.date].push({ id: `${cal.id}-${h.id}`, name: h.name, color });
      }
    }
    const visible = (id: string) => visibility[id] !== false;
    const out: Record<string, DesktopDay> = {};
    for (const d of dates) {
      const items = visibleDayItems(itemsForDate(calQ.data, d), visible);
      out[d] = normalizeDay(items, holidays[d] ?? [], d, calColors, callStatus);
    }
    return out;
  }, [dates, first, last, calQ.data, holidayCals, visibility, calColors, callStatus]);

  return { days, ready: calQ.data !== undefined };
}
