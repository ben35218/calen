jest.mock('../../../../../modules/calen-desktop', () => ({}));

import {
  addMonthsYmd, dragRange, monthGridDates, rangePrefill, shiftDate, timeLabelShort, viewTitle, weekStart,
} from '../desktopCalendar';
import { isDesktopWidth } from '../../../../lib/desktopLayout';
import { PX_PER_MIN } from '../../dayview/dayViewLayout';

describe('desktop calendar paging', () => {
  it('pages each view by its own unit', () => {
    expect(shiftDate('day', '2026-12-14', 1)).toBe('2026-12-15');
    expect(shiftDate('week', '2026-12-14', -1)).toBe('2026-12-07');
    expect(shiftDate('month', '2026-01-31', 1)).toBe('2026-02-28');
    expect(shiftDate('year', '2026-12-14', 1)).toBe('2027-12-14');
  });

  it('clamps month moves to the last day', () => {
    expect(addMonthsYmd('2024-03-31', -1)).toBe('2024-02-29');
  });

  it('starts weeks on Sunday', () => {
    expect(weekStart('2026-12-14')).toBe('2026-12-13'); // a Monday
    expect(weekStart('2026-12-13')).toBe('2026-12-13');
  });

  it('lays a month out as 6 full weeks from the Sunday before the 1st', () => {
    const g = monthGridDates('2026-12-14');
    expect(g).toHaveLength(42);
    expect(g[0]).toBe('2026-11-29');
    expect(g).toContain('2026-12-31');
  });

  it('titles each view like Apple Calendar', () => {
    expect(viewTitle('month', '2026-12-14')).toEqual({ bold: 'December', light: '2026' });
    expect(viewTitle('day', '2026-12-14')).toEqual({ bold: 'December 14, 2026', light: 'Monday' });
    expect(viewTitle('year', '2026-12-14')).toEqual({ bold: '2026', light: '' });
  });
});

describe('drag to create', () => {
  const y = (min: number) => min * PX_PER_MIN;

  it('snaps a drag to 15-minute edges in either direction', () => {
    expect(dragRange(y(9 * 60 + 5), y(10 * 60 + 20))).toEqual({ startMin: 540, endMin: 630 });
    expect(dragRange(y(10 * 60 + 20), y(9 * 60 + 5))).toEqual({ startMin: 540, endMin: 630 });
  });

  it('turns a tiny drag into an hour', () => {
    expect(dragRange(y(600), y(600))).toEqual({ startMin: 600, endMin: 660 });
  });

  it('prefills the form, rolling a midnight end into the next day', () => {
    expect(rangePrefill('2026-12-14', 540, 630)).toEqual({ allDay: false, startTime: '09:00', endTime: '10:30' });
    expect(rangePrefill('2026-12-14', 1380, 1440)).toEqual({
      allDay: false, startTime: '23:00', endTime: '00:00', endDate: '2026-12-15',
    });
  });

  it('labels start times', () => {
    expect(timeLabelShort(540)).toBe('9 AM');
    expect(timeLabelShort(13 * 60 + 30)).toBe('1:30 PM');
    expect(timeLabelShort(0)).toBe('12 AM');
  });
});

describe('desktop layout switch', () => {
  it('needs a Mac or iPad and a wide window', () => {
    expect(isDesktopWidth(1280, { isPad: false, mac: true })).toBe(true);
    expect(isDesktopWidth(1180, { isPad: true, mac: false })).toBe(true);
    expect(isDesktopWidth(820, { isPad: true, mac: false })).toBe(false);
    expect(isDesktopWidth(1000, { isPad: false, mac: false })).toBe(false);
  });
});
