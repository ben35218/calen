jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
);
// Wildroot bridge (spec: features/calendar.md — Wildroot). Pins the contract
// Wildroot already ships against: the `householdcalendar://new-event` link
// parser + its EventForm prefill, and the `wildroot-today.json` writer
// (filtering to the linked calendars + Wildroot-origin events, all-day rows,
// recurring occurrences, the slug) plus the per-calendar link setting, its
// write/clear wiring, and the one-time "Show in Wildroot?" offer.

jest.mock('../calendarData', () => ({ loadCalendarData: jest.fn() }));
jest.mock('../calendarPrefs', () => ({
  CALENDARS: [{ id: 'activities', name: 'Activities', color: '#388E3C', group: 'basic' }],
  getCalendarColorMap: jest.fn(async () => ({ activities: '#388E3C' })),
  getCustomCalendars: jest.fn(async () => [
    { id: 'custom-kids', name: 'Kids', color: '#AB47BC', access: 'full' },
    { id: 'custom-school', name: 'School', color: '#1E88E5', access: 'full', feedUrl: 'https://school.example/cal.ics' },
    { id: 'custom-holidays', name: 'Holidays', color: '#D32F2F', access: 'full', holiday: { country: 'CA' } },
    { id: 'custom-shared', name: 'Shared', color: '#43A047', access: 'view' },
  ]),
}));
jest.mock('../e2ee', () => ({ isUnlocked: jest.fn(() => true) }));
jest.mock('../../../modules/calen-widget', () => ({
  wildrootBridgeAvailable: jest.fn(() => true),
  setWildrootTodayJson: jest.fn(async () => {}),
  clearWildrootTodayFile: jest.fn(async () => {}),
}));

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  addLocalDays,
  buildWildrootFile,
  captureWildrootLink,
  hexColor,
  isWildrootUrl,
  newEventPrefill,
  openEventRoute,
  parseNewEventLink,
  parseOpenEventLink,
  refreshWildrootToday,
  getWildrootShare,
  offerWildrootLink,
  parseWildrootShare,
  resetWildrootShare,
  setWildrootCalendarShared,
  takePendingWildrootLink,
  wildrootDefaultCalendar,
  wildrootEligible,
  wildrootSlugFromUrl,
} from '../wildroot';
import { loadCalendarData } from '../calendarData';
import { isUnlocked } from '../e2ee';
import { clearWildrootTodayFile, setWildrootTodayJson, wildrootBridgeAvailable } from '../../../modules/calen-widget';
import { expandRecurringEvent } from '@household/calendar';
import { ymd } from '../calendar';
import { Alert } from 'react-native';

const enc = encodeURIComponent;
const ID = '6759a1b2c3d4e5f6a7b8c9d0';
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
    expect(takePendingWildrootLink()).toEqual({ kind: 'new-event', link: { title: 'Hike', slug: null } });
    expect(takePendingWildrootLink()).toBeNull();
  });

  it('holds an event link too, and the latest link wins', () => {
    expect(captureWildrootLink('householdcalendar://event?id=bad%20id')).toBe(false);
    expect(takePendingWildrootLink()).toBeNull();
    expect(captureWildrootLink('householdcalendar://new-event?title=Hike')).toBe(true);
    expect(captureWildrootLink(`householdcalendar://event?id=${ID}&date=2026-12-12&source=wildroot`)).toBe(true);
    expect(takePendingWildrootLink()).toEqual({
      kind: 'event',
      link: { id: ID, date: '2026-12-12', source: 'wildroot' },
    });
    expect(takePendingWildrootLink()).toBeNull();
  });
});

describe('parseOpenEventLink', () => {
  it('parses the Wildroot event-card link', () => {
    expect(parseOpenEventLink(`householdcalendar://event?id=${ID}&date=2026-12-12&source=wildroot`)).toEqual({
      id: ID,
      date: '2026-12-12',
      source: 'wildroot',
    });
    expect(parseOpenEventLink(`HouseholdCalendar:///event/?id=${ID}#x`)).toEqual({ id: ID });
  });

  it('rejects other hosts, and a missing, blank or unsafe id', () => {
    expect(parseOpenEventLink(null)).toBeNull();
    expect(parseOpenEventLink(`householdcalendar://events?id=${ID}`)).toBeNull();
    expect(parseOpenEventLink(`householdcalendar://new-event?id=${ID}`)).toBeNull();
    expect(parseOpenEventLink(`wildroot://event?id=${ID}`)).toBeNull();
    expect(parseOpenEventLink('householdcalendar://event?date=2026-12-12')).toBeNull();
    expect(parseOpenEventLink('householdcalendar://event?id=%20%20')).toBeNull();
    expect(parseOpenEventLink(`householdcalendar://event?id=${enc('../records')}`)).toBeNull();
    expect(parseOpenEventLink(`householdcalendar://event?id=${enc('a"b')}`)).toBeNull();
    expect(parseOpenEventLink(`householdcalendar://event?id=${'a'.repeat(129)}`)).toBeNull();
    expect(parseOpenEventLink('householdcalendar://event?id=%E0%A4%A')).toBeNull();
  });

  it('drops an impossible date instead of guessing', () => {
    for (const d of ['2026-02-30', '2026-13-01', '26-12-12', 'tomorrow', '']) {
      expect(parseOpenEventLink(`householdcalendar://event?id=${ID}&date=${d}`)).toEqual({ id: ID });
    }
  });

  it("strips a file id's @date suffix, using it as the day only when date is absent", () => {
    expect(parseOpenEventLink(`householdcalendar://event?id=${ID}${enc('@2026-12-14')}`)).toEqual({
      id: ID,
      date: '2026-12-14',
    });
    expect(parseOpenEventLink(`householdcalendar://event?id=${ID}@2026-12-14&date=2026-12-15`)).toEqual({
      id: ID,
      date: '2026-12-15',
    });
    expect(parseOpenEventLink(`householdcalendar://event?id=${ID}@2026-02-30`)).toEqual({ id: ID });
    expect(parseOpenEventLink('householdcalendar://event?id=@2026-12-14')).toBeNull();
  });
});

describe('openEventRoute', () => {
  it('opens EventDetail on the link day when the event is found', async () => {
    const getEvent = jest.fn(async () => ({ data: { _id: ID } }));
    await expect(openEventRoute({ id: ID, date: '2026-12-12' }, getEvent)).resolves.toEqual({
      name: 'EventDetail',
      params: { eventId: ID, date: '2026-12-12' },
    });
    expect(getEvent).toHaveBeenCalledWith(ID);
    await expect(openEventRoute({ id: ID }, getEvent)).resolves.toEqual({
      name: 'EventDetail',
      params: { eventId: ID },
    });
  });

  it('falls back to the day view (or the calendar) when the event is missing, never throwing', async () => {
    const missing = jest.fn(async () => {
      throw new Error('Not found');
    });
    await expect(openEventRoute({ id: ID, date: '2026-12-12' }, missing)).resolves.toEqual({
      name: 'CalendarDay',
      params: { date: '2026-12-12' },
    });
    await expect(openEventRoute({ id: ID }, missing)).resolves.toEqual({ name: 'CalendarHome', params: undefined });
    const empty = jest.fn(async () => ({ data: null }));
    await expect(openEventRoute({ id: ID, date: '2026-12-12' }, empty)).resolves.toEqual({
      name: 'CalendarDay',
      params: { date: '2026-12-12' },
    });
  });
});

describe('buildWildrootFile', () => {
  const DATE = '2026-12-10';
  const NOW = new Date('2026-12-10T07:00:00');
  const colors: Record<string, string> = { 'custom-kids': '#AB47BC', activities: '#388E3C' };
  const base = {
    from: DATE,
    to: DATE,
    now: NOW,
    calendarIds: ['custom-kids'],
    calendarName: 'Kids',
    colorFor: (id: string) => colors[id] ?? '#9E9E9E',
  };

  it('keeps the chosen calendar plus Wildroot-origin events, in the exact v2 shape', () => {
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
    const out = buildWildrootFile({ ...base, events });
    expect(out).toEqual({
      version: 2,
      generatedAt: NOW.toISOString(),
      from: DATE,
      to: DATE,
      calendarName: 'Kids',
      events: [
        { date: DATE, id: 'w1', title: 'Pond dipping', start: '09:30', end: '11:00', allDay: false, location: '',
          color: '#388e3c', wildrootSlug: 'pond-dipping' },
        { date: DATE, id: 'k1', title: 'Piano', start: '15:00', end: '15:45', allDay: false, location: 'Studio',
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
    const out = buildWildrootFile({ ...base, events });
    expect(out.events[0]).toEqual({
      date: DATE, id: 'k3', title: 'Museum day', start: null, end: null, allDay: true, location: '',
      color: '#ab47bc', wildrootSlug: null,
    });
    // A timed event with no end keeps end: null.
    expect(out.events[1]).toMatchObject({ id: 'k1', start: '15:00', end: null, allDay: false });
  });

  it('groups rows by day across the range, each day sorted, empty days just absent', () => {
    const events = [
      { _id: 'k5', title: 'Late', calendarType: 'custom-kids', allDay: false,
        startDate: local('2026-12-12T18:00:00'), endDate: local('2026-12-12T19:00:00') },
      { _id: 'k6', title: 'Fair', calendarType: 'custom-kids', allDay: true,
        startDate: '2026-12-12T12:00:00.000Z', endDate: '2026-12-12T12:00:00.000Z' },
      { _id: 'k7', title: 'Early', calendarType: 'custom-kids', allDay: false,
        startDate: local('2026-12-10T08:00:00'), endDate: local('2026-12-10T09:00:00') },
      // Outside the range: left out.
      { _id: 'k8', title: 'Later', calendarType: 'custom-kids', allDay: false,
        startDate: local('2026-12-14T08:00:00'), endDate: local('2026-12-14T09:00:00') },
    ] as any[];
    const out = buildWildrootFile({ ...base, from: '2026-12-10', to: '2026-12-13', events });
    expect(out.from).toBe('2026-12-10');
    expect(out.to).toBe('2026-12-13');
    expect(out.events.map((e) => [e.date, e.id])).toEqual([
      ['2026-12-10', 'k7'],
      ['2026-12-12', 'k6'],
      ['2026-12-12', 'k5'],
    ]);
  });

  it('puts a multi-day span on every day it touches, clipped to each day', () => {
    const events = [
      { _id: 'k4', title: 'Sleepover', calendarType: 'custom-kids', allDay: false,
        startDate: local('2026-12-09T18:00:00'), endDate: local('2026-12-11T10:00:00') },
      { _id: 'k9', title: 'Camp', calendarType: 'custom-kids', allDay: true,
        startDate: '2026-12-10T12:00:00.000Z', endDate: '2026-12-11T12:00:00.000Z' },
    ] as any[];
    const out = buildWildrootFile({ ...base, from: '2026-12-08', to: '2026-12-12', events });
    expect(out.events.map((e) => [e.date, e.id, e.start, e.end])).toEqual([
      ['2026-12-09', 'k4', '18:00', '23:59'],
      ['2026-12-10', 'k9', null, null],
      ['2026-12-10', 'k4', '00:00', '23:59'],
      ['2026-12-11', 'k9', null, null],
      ['2026-12-11', 'k4', '00:00', '10:00'],
    ]);
  });

  it('expands a recurring series to each occurrence with a per-day stable id', () => {
    const series = {
      _id: 'r1', title: 'Swim lessons', calendarType: 'custom-kids', allDay: false,
      startDate: local('2026-12-03T16:00:00'), endDate: local('2026-12-03T17:00:00'),
      recurrence: { freq: 'weekly' },
    };
    const occurrences = expandRecurringEvent(
      series as any, new Date('2026-12-01T00:00:00'), new Date('2026-12-21T00:00:00'),
    ) as any[];
    const out = buildWildrootFile({ ...base, from: '2026-12-01', to: '2026-12-20', events: occurrences });
    expect(out.events).toEqual(
      ['2026-12-03', '2026-12-10', '2026-12-17'].map((d) => ({
        date: d, id: `r1@${d}`, title: 'Swim lessons', start: '16:00', end: '17:00', allDay: false,
        location: '', color: '#ab47bc', wildrootSlug: null,
      })),
    );
  });

  it('keeps every linked calendar, each event wearing its own calendar color', () => {
    const events = [
      { _id: 'k1', title: 'Piano', calendarType: 'custom-kids', allDay: false,
        startDate: local('2026-12-10T15:00:00'), endDate: local('2026-12-10T16:00:00') },
      { _id: 's1', title: 'Field trip', calendarType: 'custom-school', allDay: true,
        startDate: '2026-12-10T12:00:00.000Z' },
      { _id: 'a1', title: 'Grown-up thing', calendarType: 'appointments', allDay: false,
        startDate: local('2026-12-10T10:00:00'), endDate: local('2026-12-10T11:00:00') },
    ] as any[];
    const colors2: Record<string, string> = { 'custom-kids': '#AB47BC', 'custom-school': '#1E88E5' };
    const out = buildWildrootFile({
      ...base,
      events,
      calendarIds: ['custom-kids', 'custom-school'],
      calendarName: 'Kids, School',
      colorFor: (id) => colors2[id] ?? '#9E9E9E',
    });
    expect(out.calendarName).toBe('Kids, School');
    expect(out.events.map((e) => [e.id, e.color])).toEqual([
      ['s1', '#1e88e5'],
      ['k1', '#ab47bc'],
    ]);
    // Exactly the v2 per-event keys, nothing more.
    expect(Object.keys(out.events[0]).sort()).toEqual(
      ['allDay', 'color', 'date', 'end', 'id', 'location', 'start', 'title', 'wildrootSlug'],
    );
  });
});

describe('addLocalDays', () => {
  it('walks local calendar days across month, year and DST edges', () => {
    expect(addLocalDays('2026-12-10', -30)).toBe('2026-11-10');
    expect(addLocalDays('2026-12-10', 90)).toBe('2027-03-10');
    expect(addLocalDays('2026-03-07', 1)).toBe('2026-03-08');
    expect(addLocalDays('2026-03-08', 1)).toBe('2026-03-09');
    expect(addLocalDays('2026-11-01', 1)).toBe('2026-11-02');
  });
});

describe('wildrootEligible / parseWildrootShare', () => {
  it('offers event calendars only', () => {
    expect(wildrootEligible('activities')).toBe(true);
    expect(wildrootEligible('appointments')).toBe(true);
    expect(wildrootEligible('chores')).toBe(false);
    expect(wildrootEligible('recipes')).toBe(false);
    expect(wildrootEligible('custom-kids', { holiday: undefined })).toBe(true);
    expect(wildrootEligible('custom-holidays', { holiday: { country: 'CA' } })).toBe(false);
    expect(wildrootEligible('custom-gone', null)).toBe(false);
  });

  it("reads the list, and carries over build 52's single-calendar setting", () => {
    expect(parseWildrootShare({ calendarIds: ['custom-kids', 'activities', 'custom-kids', 3] })).toEqual({
      calendarIds: ['custom-kids', 'activities'], prompted: true,
    });
    expect(parseWildrootShare({ enabled: true, calendarId: 'custom-kids' })).toEqual({
      calendarIds: ['custom-kids'], prompted: true,
    });
    // Switched off in build 52: nothing linked, but the user has seen the feature.
    expect(parseWildrootShare({ enabled: false, calendarId: 'custom-kids' })).toEqual({
      calendarIds: [], prompted: true,
    });
    expect(parseWildrootShare(null)).toEqual({ calendarIds: [], prompted: false });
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

describe('refreshWildrootToday / per-calendar links', () => {
  const todayNoon = () => ymd(new Date()) + 'T12:00:00.000Z';
  beforeEach(async () => {
    jest.clearAllMocks();
    (wildrootBridgeAvailable as jest.Mock).mockReturnValue(true);
    (isUnlocked as jest.Mock).mockReturnValue(true);
    (loadCalendarData as jest.Mock).mockResolvedValue({
      events: [
        { _id: 'k1', title: 'Piano', calendarType: 'custom-kids', allDay: true, startDate: todayNoon() },
        { _id: 'a1', title: 'Park day', calendarType: 'activities', allDay: true, startDate: todayNoon() },
        { _id: 'p1', title: 'Other', calendarType: 'appointments', allDay: true, startDate: todayNoon() },
      ],
      tasks: [], chores: [], recipes: [], trips: [], occasions: [], groceryShopping: [],
    });
    await resetWildrootShare();
    jest.clearAllMocks();
  });

  const written = () =>
    JSON.parse((setWildrootTodayJson as jest.Mock).mock.calls.at(-1)[0]);

  it('nothing linked by default: refreshing deletes the file and writes nothing', async () => {
    await refreshWildrootToday();
    expect(setWildrootTodayJson).not.toHaveBeenCalled();
    expect(clearWildrootTodayFile).toHaveBeenCalled();
  });

  it('writes version 2 covering 30 days back through 90 ahead, from one load', async () => {
    await setWildrootCalendarShared('custom-kids', true);
    const today = ymd(new Date());
    const [y, m, d] = today.split('-').map(Number);
    const file = written();
    expect(file.version).toBe(2);
    expect(file.from).toBe(ymd(new Date(y, m - 1, d - 30)));
    expect(file.to).toBe(ymd(new Date(y, m - 1, d + 90)));
    expect(file.events).toEqual([expect.objectContaining({ date: today, id: 'k1' })]);
    expect(loadCalendarData).toHaveBeenCalledTimes(1);
    expect(loadCalendarData).toHaveBeenCalledWith({
      from: new Date(y, m - 1, d - 30).toISOString(),
      to: new Date(y, m - 1, d + 91).toISOString(),
    });
  });

  it('linking calendars one by one writes all of them; unlinking the last deletes the file', async () => {
    await setWildrootCalendarShared('custom-kids', true);
    expect(written().calendarName).toBe('Kids');
    expect(written().events.map((e: any) => e.id)).toEqual(['k1']);

    await setWildrootCalendarShared('activities', true);
    expect(written().calendarName).toBe('Kids, Activities');
    expect(written().events.map((e: any) => e.id).sort()).toEqual(['a1', 'k1']);
    expect(AsyncStorage.setItem).toHaveBeenLastCalledWith(
      'hc_wildroot_share', JSON.stringify({ calendarIds: ['custom-kids', 'activities'], prompted: true }),
    );

    await setWildrootCalendarShared('custom-kids', false);
    expect(written().calendarName).toBe('Activities');
    const writes = (setWildrootTodayJson as jest.Mock).mock.calls.length;

    await setWildrootCalendarShared('activities', false);
    expect(clearWildrootTodayFile).toHaveBeenCalled();
    expect(setWildrootTodayJson).toHaveBeenCalledTimes(writes);
    expect((await getWildrootShare()).calendarIds).toEqual([]);
  });

  it('leaves the last file alone while locked, and sign-out resets + deletes', async () => {
    await setWildrootCalendarShared('custom-kids', true);
    jest.clearAllMocks();
    (isUnlocked as jest.Mock).mockReturnValue(false);
    await refreshWildrootToday();
    expect(setWildrootTodayJson).not.toHaveBeenCalled();
    expect(clearWildrootTodayFile).not.toHaveBeenCalled();

    await resetWildrootShare();
    expect(clearWildrootTodayFile).toHaveBeenCalled();
    expect(AsyncStorage.removeItem).toHaveBeenCalledWith('hc_wildroot_share');
    expect(await getWildrootShare()).toEqual({ calendarIds: [], prompted: false });
  });

  it('is a no-op on a binary without the bridge', async () => {
    (wildrootBridgeAvailable as jest.Mock).mockReturnValue(false);
    await setWildrootCalendarShared('custom-kids', true);
    expect(setWildrootTodayJson).not.toHaveBeenCalled();
    expect(clearWildrootTodayFile).not.toHaveBeenCalled();
  });

  it('a Wildroot idea lands in the first linked calendar that takes new events', async () => {
    expect(await wildrootDefaultCalendar()).toBeNull();
    // A subscription and a view-only calendar can't take a new event; skipped.
    await setWildrootCalendarShared('custom-school', true);
    await setWildrootCalendarShared('custom-shared', true);
    expect(await wildrootDefaultCalendar()).toBeNull();
    await setWildrootCalendarShared('custom-kids', true);
    await setWildrootCalendarShared('activities', true);
    expect(await wildrootDefaultCalendar()).toBe('custom-kids');
  });
});

describe('offerWildrootLink', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    (wildrootBridgeAvailable as jest.Mock).mockReturnValue(true);
    await resetWildrootShare();
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });

  it('asks once; "Show in Wildroot" links the calendar', async () => {
    await offerWildrootLink('custom-kids', 'Kids');
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    const [title, , buttons] = (Alert.alert as jest.Mock).mock.calls[0];
    expect(title).toBe('Show Kids in Wildroot?');
    await (buttons as any[]).find((b) => b.text === 'Show in Wildroot').onPress();
    await new Promise((r) => setTimeout(r, 0));
    expect((await getWildrootShare()).calendarIds).toEqual(['custom-kids']);

    await offerWildrootLink('activities', 'Activities');
    expect(Alert.alert).toHaveBeenCalledTimes(1);
  });

  it('"Not Now" settles it too, and a non-event calendar is never offered', async () => {
    await offerWildrootLink('chores', 'Chores');
    expect(Alert.alert).not.toHaveBeenCalled();
    await offerWildrootLink('activities', 'Activities');
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    await offerWildrootLink('activities', 'Activities');
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    expect((await getWildrootShare()).calendarIds).toEqual([]);
  });

  it('never asks once a calendar is linked (linking counts as having answered)', async () => {
    await setWildrootCalendarShared('activities', true);
    await offerWildrootLink('custom-kids', 'Kids');
    expect(Alert.alert).not.toHaveBeenCalled();
  });
});
