jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
);
// Wildroot bridge (spec: features/calendar.md — Wildroot). Pins the contract
// Wildroot already ships against: the `householdcalendar://new-event` link
// parser + its EventForm prefill, and the `wildroot-today.json` writer
// (filtering to the chosen calendar + Wildroot-origin events, all-day rows,
// recurring occurrences, the slug) plus the setting's write/clear wiring.

jest.mock('../calendarData', () => ({ loadCalendarData: jest.fn() }));
jest.mock('../calendarPrefs', () => ({
  CALENDARS: [{ id: 'activities', name: 'Activities', color: '#388E3C', group: 'basic' }],
  getCalendarColorMap: jest.fn(async () => ({ activities: '#388E3C' })),
  getCustomCalendars: jest.fn(async () => [{ id: 'custom-kids', name: 'Kids', color: '#AB47BC' }]),
}));
jest.mock('../e2ee', () => ({ isUnlocked: jest.fn(() => true) }));
jest.mock('../../../modules/calen-widget', () => ({
  wildrootBridgeAvailable: jest.fn(() => true),
  setWildrootTodayJson: jest.fn(async () => {}),
  clearWildrootTodayFile: jest.fn(async () => {}),
}));

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  buildWildrootToday,
  captureWildrootLink,
  hexColor,
  isWildrootUrl,
  newEventPrefill,
  parseNewEventLink,
  refreshWildrootToday,
  resetWildrootShare,
  setWildrootShare,
  takePendingWildrootLink,
  wildrootSlugFromUrl,
} from '../wildroot';
import { loadCalendarData } from '../calendarData';
import { isUnlocked } from '../e2ee';
import { clearWildrootTodayFile, setWildrootTodayJson, wildrootBridgeAvailable } from '../../../modules/calen-widget';
import { expandRecurringEvent } from '@household/calendar';
import { ymd } from '../calendar';

const enc = encodeURIComponent;
const local = (s: string) => new Date(s).toISOString();

describe('parseNewEventLink', () => {
  it('parses the full Wildroot link', () => {
    const link =
      `householdcalendar://new-event?title=${enc('Pond dipping')}&date=2026-12-12&start=09:30&end=11:00` +
      `&location=${enc('Mill Pond, Elm St')}&notes=${enc('Bring nets & jars')}` +
      `&url=${enc('wildroot://ideas/pond-dipping')}&source=wildroot`;
    expect(parseNewEventLink(link)).toEqual({
      title: 'Pond dipping',
      date: '2026-12-12',
      start: '09:30',
      end: '11:00',
      location: 'Mill Pond, Elm St',
      notes: 'Bring nets & jars',
      url: 'wildroot://ideas/pond-dipping',
      slug: 'pond-dipping',
      source: 'wildroot',
    });
  });

  it('needs only a title; "+" decodes to a space', () => {
    expect(parseNewEventLink('householdcalendar://new-event?title=Nature+walk')).toEqual({
      title: 'Nature walk',
      slug: null,
    });
  });

  it('rejects other hosts/schemes and a missing or blank title', () => {
    expect(parseNewEventLink('householdcalendar://event?title=X')).toBeNull();
    expect(parseNewEventLink('wildroot://new-event?title=X')).toBeNull();
    expect(parseNewEventLink('householdcalendar://new-event?date=2026-12-12')).toBeNull();
    expect(parseNewEventLink('householdcalendar://new-event?title=%20%20')).toBeNull();
    expect(parseNewEventLink('')).toBeNull();
    expect(parseNewEventLink(null)).toBeNull();
  });

  it('drops invalid optional values instead of guessing', () => {
    const p = parseNewEventLink(
      'householdcalendar://new-event?title=A&date=2026-02-30&start=25:00&end=10:00&url=javascript:alert(1)',
    );
    expect(p).toEqual({ title: 'A', slug: null });
    // An end without a start, or not after it, is dropped.
    expect(parseNewEventLink('householdcalendar://new-event?title=A&end=10:00')).toEqual({ title: 'A', slug: null });
    expect(parseNewEventLink('householdcalendar://new-event?title=A&start=10:00&end=09:00')).toEqual({
      title: 'A', start: '10:00', slug: null,
    });
    // A single-digit hour is normalised.
    expect(parseNewEventLink('householdcalendar://new-event?title=A&start=9:05')?.start).toBe('09:05');
  });

  it('survives a malformed escape and keeps the first of a repeated key', () => {
    expect(parseNewEventLink('householdcalendar://new-event?title=Ok&notes=%E0%A4%A&title=Second')).toEqual({
      title: 'Ok', slug: null,
    });
  });
});

describe('wildrootSlugFromUrl / isWildrootUrl', () => {
  it('extracts the slug only from wildroot://ideas/<slug>', () => {
    expect(wildrootSlugFromUrl('wildroot://ideas/leaf-rubbing')).toBe('leaf-rubbing');
    expect(wildrootSlugFromUrl('wildroot://ideas/leaf-rubbing/')).toBe('leaf-rubbing');
    expect(wildrootSlugFromUrl('wildroot://today')).toBeNull();
    expect(wildrootSlugFromUrl('https://example.com/ideas/x')).toBeNull();
    expect(wildrootSlugFromUrl(undefined)).toBeNull();
    expect(isWildrootUrl('wildroot://ideas/x')).toBe(true);
    expect(isWildrootUrl('https://x.com')).toBe(false);
  });
});

describe('newEventPrefill', () => {
  it('maps a timed link onto form keys with the shared calendar', () => {
    const link = parseNewEventLink(
      `householdcalendar://new-event?title=Bake&date=2026-12-12&start=14:00&notes=Flour&location=Home&url=${enc('wildroot://ideas/bake')}`,
    )!;
    expect(newEventPrefill(link, 'custom-kids')).toEqual({
      title: 'Bake',
      allDay: false,
      date: '2026-12-12',
      startTime: '14:00',
      endTime: '15:00', // one hour by default
      location: 'Home',
      description: 'Flour',
      url: 'wildroot://ideas/bake',
      calendarType: 'custom-kids',
    });
  });

  it('is all-day without a start, caps a late default end, and leaves the calendar alone when none is set', () => {
    expect(newEventPrefill({ title: 'X', slug: null })).toEqual({ title: 'X', allDay: true });
    expect(newEventPrefill({ title: 'X', start: '23:30', slug: null }, null)).toMatchObject({
      startTime: '23:30', endTime: '23:59',
    });
  });
});

describe('pending link', () => {
  it('holds a captured link until taken, and ignores non-links', () => {
    expect(captureWildrootLink('https://example.com')).toBe(false);
    expect(takePendingWildrootLink()).toBeNull();
    expect(captureWildrootLink('householdcalendar://new-event?title=Hike')).toBe(true);
    expect(takePendingWildrootLink()).toEqual({ title: 'Hike', slug: null });
    expect(takePendingWildrootLink()).toBeNull();
  });
});

describe('buildWildrootToday', () => {
  const DATE = '2026-12-10';
  const NOW = new Date('2026-12-10T07:00:00');
  const colors: Record<string, string> = { 'custom-kids': '#AB47BC', activities: '#388E3C' };
  const base = {
    date: DATE,
    now: NOW,
    calendarId: 'custom-kids',
    calendarName: 'Kids',
    colorFor: (id: string) => colors[id] ?? '#9E9E9E',
  };

  it('keeps the chosen calendar plus Wildroot-origin events, in the exact shape', () => {
    const events = [
      { _id: 'k1', title: 'Piano', calendarType: 'custom-kids', allDay: false,
        startDate: local('2026-12-10T15:00:00'), endDate: local('2026-12-10T15:45:00'), location: 'Studio' },
      { _id: 'a1', title: 'Dentist (grown-up)', calendarType: 'appointments', allDay: false,
        startDate: local('2026-12-10T10:00:00'), endDate: local('2026-12-10T11:00:00') },
      { _id: 'w1', title: 'Pond dipping', calendarType: 'activities', allDay: false,
        startDate: local('2026-12-10T09:30:00'), endDate: local('2026-12-10T11:00:00'),
        url: 'wildroot://ideas/pond-dipping' },
      { _id: 'k2', title: 'Cancelled class', calendarType: 'custom-kids', allDay: false, cancelled: true,
        startDate: local('2026-12-10T12:00:00'), endDate: local('2026-12-10T13:00:00') },
    ] as any[];
    const out = buildWildrootToday({ ...base, events });
    expect(out).toEqual({
      version: 1,
      generatedAt: NOW.toISOString(),
      date: DATE,
      calendarName: 'Kids',
      events: [
        { id: 'w1', title: 'Pond dipping', start: '09:30', end: '11:00', allDay: false, location: '',
          color: '#388e3c', wildrootSlug: 'pond-dipping' },
        { id: 'k1', title: 'Piano', start: '15:00', end: '15:45', allDay: false, location: 'Studio',
          color: '#ab47bc', wildrootSlug: null },
      ],
    });
  });

  it('writes all-day events with null times, first', () => {
    const events = [
      { _id: 'k1', title: 'Piano', calendarType: 'custom-kids', allDay: false,
        startDate: local('2026-12-10T15:00:00') },
      { _id: 'k3', title: 'Museum day', calendarType: 'custom-kids', allDay: true,
        startDate: '2026-12-10T12:00:00.000Z', endDate: '2026-12-10T12:00:00.000Z' },
    ] as any[];
    const out = buildWildrootToday({ ...base, events });
    expect(out.events[0]).toEqual({
      id: 'k3', title: 'Museum day', start: null, end: null, allDay: true, location: '',
      color: '#ab47bc', wildrootSlug: null,
    });
    // A timed event with no end keeps end: null.
    expect(out.events[1]).toMatchObject({ id: 'k1', start: '15:00', end: null, allDay: false });
  });

  it("clips a span to today's 00:00–23:59", () => {
    const events = [
      { _id: 'k4', title: 'Sleepover', calendarType: 'custom-kids', allDay: false,
        startDate: local('2026-12-09T18:00:00'), endDate: local('2026-12-11T10:00:00') },
    ] as any[];
    expect(buildWildrootToday({ ...base, events }).events[0]).toMatchObject({ start: '00:00', end: '23:59' });
  });

  it("expands a recurring series to today's occurrence with a per-day stable id", () => {
    const series = {
      _id: 'r1', title: 'Swim lessons', calendarType: 'custom-kids', allDay: false,
      startDate: local('2026-12-03T16:00:00'), endDate: local('2026-12-03T17:00:00'),
      recurrence: { freq: 'weekly' },
    };
    const from = new Date('2026-12-10T00:00:00');
    const to = new Date('2026-12-11T00:00:00');
    const today = expandRecurringEvent(series as any, from, to) as any[];
    expect(today).toHaveLength(1);
    const out = buildWildrootToday({ ...base, events: today });
    expect(out.events).toEqual([
      { id: 'r1@2026-12-10', title: 'Swim lessons', start: '16:00', end: '17:00', allDay: false,
        location: '', color: '#ab47bc', wildrootSlug: null },
    ]);
  });
});

describe('hexColor', () => {
  it('normalises to #rrggbb', () => {
    expect(hexColor('#ABC')).toBe('#aabbcc');
    expect(hexColor('#AB47BC')).toBe('#ab47bc');
    expect(hexColor('#AB47BC80')).toBe('#ab47bc');
    expect(hexColor('purple')).toBe('#9e9e9e');
  });
});

describe('refreshWildrootToday / setting', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    (wildrootBridgeAvailable as jest.Mock).mockReturnValue(true);
    (isUnlocked as jest.Mock).mockReturnValue(true);
    (loadCalendarData as jest.Mock).mockResolvedValue({
      events: [
        { _id: 'k1', title: 'Piano', calendarType: 'custom-kids', allDay: true,
          startDate: ymd(new Date()) + 'T12:00:00.000Z' },
        { _id: 'a1', title: 'Other', calendarType: 'activities', allDay: true,
          startDate: ymd(new Date()) + 'T12:00:00.000Z' },
      ],
      tasks: [], chores: [], recipes: [], trips: [], occasions: [], groceryShopping: [],
    });
    await resetWildrootShare();
    jest.clearAllMocks();
  });

  it('is off by default: refreshing deletes the file and writes nothing', async () => {
    await refreshWildrootToday();
    expect(setWildrootTodayJson).not.toHaveBeenCalled();
    expect(clearWildrootTodayFile).toHaveBeenCalled();
  });

  it('turning it on writes the chosen calendar; turning it off deletes the file', async () => {
    await setWildrootShare({ enabled: true, calendarId: 'custom-kids' });
    expect(setWildrootTodayJson).toHaveBeenCalledTimes(1);
    const json = JSON.parse((setWildrootTodayJson as jest.Mock).mock.calls[0][0]);
    expect(json.calendarName).toBe('Kids');
    expect(json.events.map((e: any) => e.id)).toEqual(['k1']);
    expect(AsyncStorage.setItem).toHaveBeenCalledWith(
      'hc_wildroot_share', JSON.stringify({ enabled: true, calendarId: 'custom-kids' }),
    );

    await setWildrootShare({ enabled: false, calendarId: 'custom-kids' });
    expect(clearWildrootTodayFile).toHaveBeenCalled();
    expect(setWildrootTodayJson).toHaveBeenCalledTimes(1);
  });

  it('leaves the last file alone while locked, and sign-out resets + deletes', async () => {
    await setWildrootShare({ enabled: true, calendarId: 'custom-kids' });
    jest.clearAllMocks();
    (isUnlocked as jest.Mock).mockReturnValue(false);
    await refreshWildrootToday();
    expect(setWildrootTodayJson).not.toHaveBeenCalled();
    expect(clearWildrootTodayFile).not.toHaveBeenCalled();

    await resetWildrootShare();
    expect(clearWildrootTodayFile).toHaveBeenCalled();
    expect(AsyncStorage.removeItem).toHaveBeenCalledWith('hc_wildroot_share');
  });

  it('is a no-op on a binary without the bridge', async () => {
    (wildrootBridgeAvailable as jest.Mock).mockReturnValue(false);
    await setWildrootShare({ enabled: true, calendarId: 'custom-kids' });
    expect(setWildrootTodayJson).not.toHaveBeenCalled();
    expect(clearWildrootTodayFile).not.toHaveBeenCalled();
  });
});
