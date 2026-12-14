// Pure helpers for the desktop calendar shell (Apple Calendar for macOS
// layout): view paging, titles, grid ranges, drag-to-create snapping.
import type { ContextMenuItem } from '../../../../modules/calen-desktop';
import { DAY_MIN, PX_PER_MIN } from '../dayview/dayViewLayout';

export type DesktopView = 'day' | 'week' | 'month' | 'year';

export const DESKTOP_VIEWS: { key: DesktopView; label: string }[] = [
  { key: 'day', label: 'Day' },
  { key: 'week', label: 'Week' },
  { key: 'month', label: 'Month' },
  { key: 'year', label: 'Year' },
];

export const eventMenuItems: ContextMenuItem[] = [
  { id: 'info', title: 'Get Info', systemImage: 'info.circle' },
  { id: 'edit', title: 'Edit', systemImage: 'pencil' },
  { id: 'delete', title: 'Delete', systemImage: 'trash', destructive: true },
];

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const pad = (n: number) => String(n).padStart(2, '0');

export function parseYmd(d: string): Date {
  return new Date(d + 'T12:00:00');
}

export function toYmd(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function addDaysYmd(d: string, n: number): string {
  const x = parseYmd(d);
  x.setDate(x.getDate() + n);
  return toYmd(x);
}

// Months move by calendar month, clamping the day (Jan 31 + 1 month = Feb 28).
export function addMonthsYmd(d: string, n: number): string {
  const x = parseYmd(d);
  const day = x.getDate();
  x.setDate(1);
  x.setMonth(x.getMonth() + n);
  const last = new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate();
  x.setDate(Math.min(day, last));
  return toYmd(x);
}

// Weeks start on Sunday, like the phone month grid.
export function weekStart(d: string): string {
  return addDaysYmd(d, -parseYmd(d).getDay());
}

// ‹ / › in the toolbar (and ←/→ on the keyboard) page by the view's unit.
export function shiftDate(view: DesktopView, d: string, dir: 1 | -1): string {
  switch (view) {
    case 'day': return addDaysYmd(d, dir);
    case 'week': return addDaysYmd(d, 7 * dir);
    case 'month': return addMonthsYmd(d, dir);
    case 'year': return addMonthsYmd(d, 12 * dir);
  }
}

export function viewTitle(view: DesktopView, d: string): { bold: string; light: string } {
  const x = parseYmd(d);
  const month = MONTHS[x.getMonth()];
  const year = String(x.getFullYear());
  switch (view) {
    case 'day':
      return { bold: `${month} ${x.getDate()}, ${year}`, light: WEEKDAYS[x.getDay()] };
    case 'week':
    case 'month':
      return { bold: month, light: year };
    case 'year':
      return { bold: year, light: '' };
  }
}

// The 6×7 days a month page shows, starting on the Sunday on/before the 1st.
export function monthGridDates(d: string): string[] {
  const x = parseYmd(d);
  const first = toYmd(new Date(x.getFullYear(), x.getMonth(), 1, 12));
  const start = weekStart(first);
  return Array.from({ length: 42 }, (_, i) => addDaysYmd(start, i));
}

export function monthName(month: number): string {
  return MONTHS[month];
}

// Click-and-drag on the hour grid → a timed range snapped to 15 minutes,
// at least 15 minutes long, inside the day. A click-sized drag (under one
// slot) becomes an hour, like the phone's long-press draft.
export function dragRange(y0: number, y1: number): { startMin: number; endMin: number } {
  const toMin = (y: number) => Math.min(DAY_MIN, Math.max(0, y / PX_PER_MIN));
  const a = toMin(Math.min(y0, y1));
  const b = toMin(Math.max(y0, y1));
  let startMin = Math.floor(a / 15) * 15;
  let endMin = Math.ceil(b / 15) * 15;
  if (endMin - startMin < 15) endMin = Math.min(DAY_MIN, startMin + 60);
  if (startMin >= DAY_MIN) startMin = DAY_MIN - 15;
  return { startMin, endMin };
}

// EventForm prefill for a drafted range (same shape as longPressDraft).
export function rangePrefill(date: string, startMin: number, endMin: number) {
  const hm = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
  return endMin >= DAY_MIN
    ? { allDay: false, startTime: hm(startMin), endTime: hm(endMin - DAY_MIN), endDate: addDaysYmd(date, 1) }
    : { allDay: false, startTime: hm(startMin), endTime: hm(endMin) };
}

// "9 AM" / "9:30 AM" — the start time beside a timed event in Month view.
export function timeLabelShort(min: number): string {
  const h24 = Math.floor(min / 60) % 24;
  const h = h24 % 12 === 0 ? 12 : h24 % 12;
  const m = min % 60;
  return `${m === 0 ? h : `${h}:${pad(m)}`} ${h24 < 12 ? 'AM' : 'PM'}`;
}
