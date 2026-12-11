// Wildroot bridge (spec: features/calendar.md — Wildroot). Wildroot is the
// owner's companion iPhone app (unschooling / family learning, same Apple team
// and App Group). The two apps talk ON THE DEVICE ONLY — nothing goes through
// any server, so Calen's end-to-end encryption is untouched:
//
//   Wildroot → Calen: a `householdcalendar://new-event?…` link opens Calen's
//   New Event form prefilled (parseNewEventLink + newEventPrefill). The person
//   reviews it and taps Save; nothing saves on its own.
//
//   Calen → Wildroot: while one or more calendars are linked ("Show in
//   Wildroot" on each calendar's Edit Calendar screen), Calen writes today's
//   events from those calendars (plus any event that came from Wildroot) to
//   `wildroot-today.json` in the shared App Group container, through the
//   widget's native module with the widget's file protection. Wildroot only
//   reads it. Unlinking the last calendar / sign-out / household change delete it.
//
// Provenance: an event "came from Wildroot" when its sealed `url` is a
// `wildroot://ideas/<slug>` link. The url rides inside the event's E2EE seal
// (EVENT_ENC), so the slug survives every edit and re-seal with no new field.

import { useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { CalendarEvent } from '../api';
import { CALENDARS, getCalendarColorMap, getCustomCalendars } from './calendarPrefs';
import { colorOf, itemsForDate, ymd } from './calendar';
import {
  clearWildrootTodayFile,
  setWildrootTodayJson,
  wildrootBridgeAvailable,
} from '../../modules/calen-widget';

export const WILDROOT_TODAY_VERSION = 1;

// ── Links ────────────────────────────────────────────────────────────────────

const MAX_TITLE = 200;
const MAX_LOCATION = 500;
const MAX_NOTES = 4000;
const MAX_URL = 2000;

export interface WildrootNewEvent {
  title: string;
  date?: string; // YYYY-MM-DD
  start?: string; // HH:MM, 24-hour
  end?: string; // HH:MM, 24-hour, after start
  location?: string;
  notes?: string;
  url?: string; // wildroot://… or http(s)://…
  slug: string | null; // from a wildroot://ideas/<slug> url
  source?: string;
}

// `wildroot://ideas/<slug>` → slug; anything else → null.
export function wildrootSlugFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const m = /^wildroot:\/\/ideas\/([^/?#\s]+)\/?(?:[?#].*)?$/i.exec(url.trim());
  if (!m) return null;
  let slug: string;
  try {
    slug = decodeURIComponent(m[1]);
  } catch {
    return null;
  }
  return /^[A-Za-z0-9._~-]{1,200}$/.test(slug) ? slug : null;
}

// Any wildroot:// link (the "Open in Wildroot" row on the event view).
export function isWildrootUrl(url: string | null | undefined): boolean {
  return !!url && /^wildroot:\/\//i.test(url.trim());
}

function decodeParam(v: string): string | null {
  try {
    return decodeURIComponent(v.replace(/\+/g, ' '));
  } catch {
    return null;
  }
}

function parseQuery(q: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of q.split('&')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    const key = decodeParam(eq < 0 ? part : part.slice(0, eq));
    const val = decodeParam(eq < 0 ? '' : part.slice(eq + 1));
    if (key == null || val == null) continue;
    if (!(key in out)) out[key] = val; // first occurrence wins
  }
  return out;
}

function validDate(s: string | undefined): string | undefined {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return undefined;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? s : undefined;
}

function validTime(s: string | undefined): string | undefined {
  const m = s ? /^(\d{1,2}):(\d{2})$/.exec(s.trim()) : null;
  if (!m) return undefined;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return undefined;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

function clean(s: string | undefined, max: number): string | undefined {
  const t = s?.trim();
  return t ? t.slice(0, max) : undefined;
}

// `householdcalendar://new-event?title=…&date=…&start=…&end=…&location=…
// &notes=…&url=wildroot://ideas/<slug>&source=wildroot` → the draft, or null
// when the link isn't a new-event link or has no title. Invalid optional
// parameters are dropped, never guessed at.
export function parseNewEventLink(raw: string | null | undefined): WildrootNewEvent | null {
  if (!raw) return null;
  const m = /^householdcalendar:\/\/\/?new-event\/?(?:\?([^#]*))?(?:#.*)?$/i.exec(raw.trim());
  if (!m) return null;
  const p = parseQuery(m[1] ?? '');
  const title = clean(p.title, MAX_TITLE);
  if (!title) return null;

  const start = validTime(p.start);
  let end = start ? validTime(p.end) : undefined;
  if (start && end && end <= start) end = undefined;

  const rawUrl = clean(p.url, MAX_URL);
  const url = rawUrl && /^(wildroot|https?):\/\//i.test(rawUrl) ? rawUrl : undefined;

  const out: WildrootNewEvent = { title, slug: wildrootSlugFromUrl(url) };
  const date = validDate(p.date);
  if (date) out.date = date;
  if (start) out.start = start;
  if (end) out.end = end;
  const location = clean(p.location, MAX_LOCATION);
  if (location) out.location = location;
  const notes = clean(p.notes, MAX_NOTES);
  if (notes) out.notes = notes;
  if (url) out.url = url;
  const source = clean(p.source, 50);
  if (source) out.source = source;
  return out;
}

function plusHour(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  const total = Math.min(h * 60 + m + 60, 23 * 60 + 59);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

// The EventForm `prefill` for a link: form-state keys only. No start time →
// an all-day event; a start without an end → one hour (Apple's default),
// capped at 23:59. `calendarId` is the linked calendar ideas land in, if any.
export function newEventPrefill(link: WildrootNewEvent, calendarId?: string | null): Record<string, unknown> {
  const out: Record<string, unknown> = { title: link.title, allDay: !link.start };
  if (link.date) out.date = link.date;
  if (link.start) {
    out.startTime = link.start;
    out.endTime = link.end ?? plusHour(link.start);
  }
  if (link.location) out.location = link.location;
  if (link.notes) out.description = link.notes;
  if (link.url) out.url = link.url;
  if (calendarId) out.calendarType = calendarId;
  return out;
}

// ── Pending link (held until signed in + unlocked) ──────────────────────────
// In memory only: a link that arrives before sign-in or unlock waits here and
// is opened by useWildrootLinks once the app can show the form.

let pendingLink: WildrootNewEvent | null = null;
const pendingSubs = new Set<() => void>();

export function captureWildrootLink(raw: string | null | undefined): boolean {
  const link = parseNewEventLink(raw);
  if (!link) return false;
  pendingLink = link;
  pendingSubs.forEach((fn) => fn());
  return true;
}

export function peekPendingWildrootLink(): WildrootNewEvent | null {
  return pendingLink;
}

export function takePendingWildrootLink(): WildrootNewEvent | null {
  const link = pendingLink;
  pendingLink = null;
  return link;
}

export function subscribePendingWildrootLink(fn: () => void): () => void {
  pendingSubs.add(fn);
  return () => {
    pendingSubs.delete(fn);
  };
}

// ── Setting (device-local) ──────────────────────────────────────────────────
// Which calendars this phone shows in Wildroot: zero or more ids, oldest link
// first (the first writable one is where Wildroot ideas land). Set per calendar
// from its Edit Calendar screen; `prompted` records that the one-time "Show
// this calendar in Wildroot?" offer (after the first Wildroot event is saved)
// has been made.

const SHARE_KEY = 'hc_wildroot_share';

export interface WildrootShare {
  calendarIds: string[];
  prompted: boolean;
}

export const DEFAULT_WILDROOT_SHARE: WildrootShare = { calendarIds: [], prompted: false };

// Calendars whose events can go to Wildroot: the event calendars (built-in
// Activities / Appointments, any custom calendar including subscriptions).
// Holiday calendars and the feature calendars (chores, meals, …) hold no
// events, so they never offer it.
const BUILT_IN_EVENT_CALENDARS = ['activities', 'appointments'];
export function wildrootEligible(id: string, custom?: { holiday?: unknown } | null): boolean {
  if (BUILT_IN_EVENT_CALENDARS.includes(id)) return true;
  return id.startsWith('custom-') && !!custom && !custom.holiday;
}

// Stored shape → state. Accepts the build-52 single-calendar form
// ({enabled, calendarId}) so an early tester keeps their link.
export function parseWildrootShare(raw: unknown): WildrootShare {
  const saved = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  let ids: string[] = [];
  if (Array.isArray(saved.calendarIds)) {
    ids = saved.calendarIds.filter((v): v is string => typeof v === 'string' && !!v);
  } else if (saved.enabled === true && typeof saved.calendarId === 'string' && saved.calendarId) {
    ids = [saved.calendarId];
  }
  return {
    calendarIds: [...new Set(ids)],
    prompted: saved.prompted === true || ids.length > 0 || typeof saved.calendarId === 'string',
  };
}

let shareState: WildrootShare | null = null;
let shareLoad: Promise<void> | null = null;
const shareSubs = new Set<() => void>();

function ensureShareLoaded(): Promise<void> {
  if (!shareLoad) {
    shareLoad = (async () => {
      try {
        const raw = await AsyncStorage.getItem(SHARE_KEY);
        shareState = parseWildrootShare(raw ? JSON.parse(raw) : null);
      } catch {
        shareState = { ...DEFAULT_WILDROOT_SHARE };
      }
      shareSubs.forEach((fn) => fn());
    })();
  }
  return shareLoad;
}

function currentShare(): WildrootShare {
  const s = shareState ?? DEFAULT_WILDROOT_SHARE;
  return { calendarIds: [...s.calendarIds], prompted: s.prompted };
}

export async function getWildrootShare(): Promise<WildrootShare> {
  await ensureShareLoaded();
  return currentShare();
}

async function writeShare(next: WildrootShare): Promise<void> {
  shareState = { calendarIds: [...next.calendarIds], prompted: next.prompted };
  shareSubs.forEach((fn) => fn());
  await AsyncStorage.setItem(SHARE_KEY, JSON.stringify(shareState)).catch(() => {});
}

// Link or unlink one calendar, and apply it right away: the file is rewritten
// with the new set, or deleted when the last calendar is unlinked. A pass that
// started under the old set finishes first, then a fresh one runs.
export async function setWildrootCalendarShared(calendarId: string, on: boolean): Promise<void> {
  await ensureShareLoaded();
  const cur = currentShare();
  const has = cur.calendarIds.includes(calendarId);
  if (on === has) return;
  await writeShare({
    calendarIds: on ? [...cur.calendarIds, calendarId] : cur.calendarIds.filter((id) => id !== calendarId),
    prompted: true,
  });
  if (inFlight) await inFlight;
  await refreshWildrootToday();
}

export async function markWildrootPrompted(): Promise<void> {
  await ensureShareLoaded();
  if (shareState?.prompted) return;
  await writeShare({ ...currentShare(), prompted: true });
}

// Sign-out: the links are the old account's choice, and a different account
// signing in on this phone must opt in for itself. The file goes too.
export async function resetWildrootShare(): Promise<void> {
  shareState = { ...DEFAULT_WILDROOT_SHARE, calendarIds: [] };
  shareLoad = Promise.resolve();
  shareSubs.forEach((fn) => fn());
  await AsyncStorage.removeItem(SHARE_KEY).catch(() => {});
  await clearWildrootToday();
}

export function useWildrootShare() {
  const [share, setShare] = useState<WildrootShare>(currentShare());
  useEffect(() => {
    const sub = () => setShare(currentShare());
    shareSubs.add(sub);
    ensureShareLoaded().then(sub);
    return () => {
      shareSubs.delete(sub);
    };
  }, []);
  return {
    share,
    isShared: (id: string) => share.calendarIds.includes(id),
    setShared: (id: string, on: boolean) => setWildrootCalendarShared(id, on),
  };
}

// Where a Wildroot link's New Event lands: the first linked calendar an event
// can be written to (built-in, or a custom one that is not a subscription /
// holiday and that this user has Full Access to). Null → the form's default.
export async function wildrootDefaultCalendar(): Promise<string | null> {
  const { calendarIds } = await getWildrootShare();
  if (!calendarIds.length) return null;
  const customs = await getCustomCalendars();
  return (
    calendarIds.find((id) => {
      if (BUILT_IN_EVENT_CALENDARS.includes(id)) return true;
      const c = customs.find((x) => x.id === id);
      return !!c && !c.feedUrl && !c.holiday && c.access === 'full';
    }) ?? null
  );
}

// The one-time offer after the first event from a Wildroot link is saved while
// no calendar is linked: "Show <Calendar> in Wildroot?". Asked once per phone
// (either answer settles it); iOS builds with the bridge only.
export async function offerWildrootLink(calendarId: string, calendarName: string): Promise<void> {
  if (!wildrootBridgeAvailable()) return;
  const share = await getWildrootShare();
  if (share.prompted || share.calendarIds.length) return;
  if (!wildrootEligible(calendarId, calendarId.startsWith('custom-') ? (await getCustomCalendars()).find((c) => c.id === calendarId) : null)) return;
  await markWildrootPrompted();
  const { Alert } = require('react-native') as typeof import('react-native');
  Alert.alert(
    `Show ${calendarName} in Wildroot?`,
    `Wildroot's Today page will show today's events from ${calendarName}. They're shared on this phone only. You can change this in the calendar's settings.`,
    [
      { text: 'Not Now', style: 'cancel' },
      { text: 'Show in Wildroot', onPress: () => void setWildrootCalendarShared(calendarId, true) },
    ],
  );
}

// ── Today file ──────────────────────────────────────────────────────────────

export interface WildrootTodayEvent {
  id: string;
  title: string;
  start: string | null;
  end: string | null;
  allDay: boolean;
  location: string;
  color: string;
  wildrootSlug: string | null;
}

export interface WildrootToday {
  version: number;
  generatedAt: string;
  date: string;
  calendarName: string;
  events: WildrootTodayEvent[];
}

function hhmm(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// '#RGB' / '#RRGGBB' / '#RRGGBBAA' → '#rrggbb'.
export function hexColor(c: string | undefined): string {
  const s = (c ?? '').trim().toLowerCase();
  let m = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(s);
  if (m) return `#${m[1]}${m[1]}${m[2]}${m[2]}${m[3]}${m[3]}`;
  m = /^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/.exec(s);
  return m ? `#${m[1]}` : '#9e9e9e';
}

// Pure assembly — exported for tests. `events` are the already-expanded
// records touching `date` (itemsForDate output: recurring series arrive as
// today's occurrence). Keeps the linked calendars' events plus any event that
// came from Wildroot; skips cancelled ones. `calendarName` is the linked
// calendars' names joined ("Kids, School") — the v1 file has one name field,
// and each event's `color` tells its calendar apart. Times are local HH:MM, clipped to
// the day (a span that began earlier starts at 00:00; one running past
// midnight ends at 23:59).
export function buildWildrootToday(input: {
  events: CalendarEvent[];
  date: string;
  now: Date;
  calendarIds: string[];
  calendarName: string;
  colorFor: (calendarId: string) => string;
}): WildrootToday {
  const { events, date, now, calendarName, colorFor } = input;
  const linked = new Set(input.calendarIds);
  const rows: WildrootTodayEvent[] = [];
  const seen = new Set<string>();
  for (const e of events) {
    if (e.cancelled) continue;
    const slug = wildrootSlugFromUrl(e.url);
    if (!linked.has(e.calendarType) && !slug) continue;
    const recurring = !!e.recurrence?.freq || !!(e as { _instanceDate?: string })._instanceDate;
    const id = recurring ? `${e._id}@${date}` : String(e._id);
    if (seen.has(id)) continue;
    seen.add(id);
    let start: string | null = null;
    let end: string | null = null;
    if (!e.allDay) {
      const s = new Date(e.startDate);
      start = ymd(s) < date ? '00:00' : hhmm(s);
      if (e.endDate) {
        const en = new Date(e.endDate);
        end = ymd(en) > date ? '23:59' : hhmm(en);
      }
    }
    rows.push({
      id,
      title: e.title ?? '',
      start,
      end,
      allDay: !!e.allDay,
      location: e.location ?? '',
      color: hexColor(colorFor(e.calendarType)),
      wildrootSlug: slug,
    });
  }
  rows.sort((a, b) => {
    if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
    return (a.start ?? '').localeCompare(b.start ?? '') || a.title.localeCompare(b.title);
  });
  return {
    version: WILDROOT_TODAY_VERSION,
    generatedAt: now.toISOString(),
    date,
    calendarName,
    events: rows,
  };
}

// Linked calendars' names in link order; ids of calendars that no longer
// exist (deleted since) are left out.
async function calendarNamesFor(ids: string[]): Promise<string> {
  const customs = await getCustomCalendars();
  return ids
    .map((id) => CALENDARS.find((c) => c.id === id)?.name ?? customs.find((c) => c.id === id)?.name)
    .filter((n): n is string => !!n)
    .join(', ');
}

async function runWildrootRefresh(): Promise<void> {
  if (!wildrootBridgeAvailable()) return;
  const share = await getWildrootShare();
  if (!share.calendarIds.length) {
    await clearWildrootTodayFile();
    return;
  }
  // Deferred: the data + crypto stack is only needed for an actual write, and
  // the screens that import this module (calendar settings) stay light.
  const { isUnlocked } = require('./e2ee') as typeof import('./e2ee');
  const { loadCalendarData } = require('./calendarData') as typeof import('./calendarData');
  // Locked vault: nothing decrypts. Leave the last file standing (same user's
  // data, same doctrine as the widget); sign-out clears explicitly.
  if (!isUnlocked()) return;
  const now = new Date();
  const date = ymd(now);
  const from = new Date(now);
  from.setHours(0, 0, 0, 0);
  const to = new Date(from.getTime() + 86400000);
  const data = await loadCalendarData({ from: from.toISOString(), to: to.toISOString() });
  const [calColors, calendarName] = await Promise.all([
    getCalendarColorMap(),
    calendarNamesFor(share.calendarIds),
  ]);
  const today = buildWildrootToday({
    events: itemsForDate(data, date).events,
    date,
    now,
    calendarIds: share.calendarIds,
    calendarName,
    colorFor: (id) => calColors[id] ?? colorOf(id),
  });
  // The links may have changed mid-pass.
  if (JSON.stringify(shareState?.calendarIds ?? []) !== JSON.stringify(share.calendarIds)) return;
  await setWildrootTodayJson(JSON.stringify(today));
}

// Single-flight like the widget writer; errors leave the previous file and
// the next trigger retries.
let inFlight: Promise<void> | null = null;
export function refreshWildrootToday(): Promise<void> {
  if (inFlight) return inFlight;
  inFlight = runWildrootRefresh()
    .catch(() => {})
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

export async function clearWildrootToday(): Promise<void> {
  if (!wildrootBridgeAvailable()) return;
  try {
    await clearWildrootTodayFile();
  } catch {
    // Best-effort.
  }
}
