import { startTransition, useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  getAllHolidayIds,
  getCountryHolidayIds,
  getHolidayDefs,
  holidayCalendarName,
  COUNTRIES,
  DEFAULT_COUNTRY,
  CountryCode,
} from './holidays';
import { applyCalendarColorOverrides } from './calendar';
import {
  customCalendarsApi,
  settingsApi,
  CustomCalendarRecord,
  CalendarAccess,
  CalendarPrefsPayload,
} from '../api';

// AsyncStorage-backed equivalents of the web's localStorage singletons
// (hc_calendar_visibility / hc_holiday_enabled). A tiny subscriber store keeps
// every mounted hook in sync, mirroring Vue's module-level refs so a change in
// CalendarsView/HolidaysView is reflected live in the calendar + events list.

const VIS_KEY = 'hc_calendar_visibility';
const HOL_KEY = 'hc_holiday_enabled'; // legacy: enabled list from the CA-only era
const HOL_DISABLED_KEY = 'hc_holiday_disabled'; // legacy: single-calendar disabled list
const HOL_COUNTRY_KEY = 'hc_holiday_country'; // legacy: single global country choice
// The per-country holiday calendars (device-local; each an added country).
// Legacy since holiday calendars became server-backed CustomCalendars — read
// once as the migration source, then left untouched.
const HOL_CALS_KEY = 'hc_holiday_calendars';
// Set once device-local holiday calendars have been uploaded as server-backed
// CustomCalendars (guards against re-seeding a deleted holiday calendar).
const HOL_MIGRATED_KEY = 'hc_holiday_cals_migrated';
// The built-in id the single Holidays calendar used before per-country calendars.
const LEGACY_HOLIDAY_ID = 'canadian-holidays';
// User-chosen color overrides (calendar id → hex). A CACHE of an account
// setting, not a device setting — see hydrateAccountPrefsFromServer.
const COLORS_KEY = 'hc_calendar_colors';
// User-chosen display order for calendars (a list of calendar ids). Sparse:
// ids not listed fall back to their natural order after the listed ones, so a
// newly added calendar simply appends. Device-local, like the other prefs.
const ORDER_KEY = 'hc_calendar_order';
// User-chosen display order for the audience GROUPS the calendar lists are
// sectioned by (household / just me / shared). Same sparse rule as ORDER_KEY:
// a key not listed trails in its natural order.
const GROUP_ORDER_KEY = 'hc_calendar_group_order';
const CUSTOM_KEY = 'hc_custom_calendars';
// Set once the device's pre-server (local-only) custom calendars have been
// uploaded; guards against re-creating calendars deleted on another device.
const CUSTOM_SYNCED_KEY = 'hc_custom_calendars_synced';
const DELETED_DEFAULTS_KEY = 'hc_deleted_default_calendars';
const DEFAULT_ALERTS_OFF_KEY = 'hc_default_calendar_alerts_off';
// Calendars the user moved to the Archive (ids, built-in or custom). An
// archived calendar is filed in its own collapsed section of the Calendars
// view and is hidden on the calendar by default. A CACHE of an account setting.
const ARCHIVED_KEY = 'hc_archived_calendars';
// Set once the built-in "Vacations" calendar's stored prefs have been remapped
// from its old id (`vacations`) to `trips` (see migrateVacationsToTrips).
const TRIPS_RENAME_KEY = 'hc_trips_rename_migrated';
// The month grid's display density (the top-right view switcher). Device-local,
// like the other calendar prefs; mirrors Apple Calendar's Compact/Stacked/
// Details/List modes.
const DENSITY_KEY = 'hc_month_density';
// The day view's display mode (its own top-right view switcher). Device-local;
// mirrors Apple Calendar's Single Day / Multi Day / List day modes.
const DAY_VIEW_KEY = 'hc_day_view_mode';
// Calendar-level alert config for the Occasions calendar (birthdays + labeled
// contact dates). One config for the whole calendar — no per-occasion override.
// On-device reminders (lib/notifications) read it. Defaults: an alert at NOON
// the day of the occasion AND one 2 weeks (14 days) before.
//
// This key (and the holiday one below) is a CACHE of an account setting, not a
// device setting — see hydrateAccountPrefsFromServer.
const OCCASION_ALERTS_KEY = 'hc_occasion_alert_prefs';
// Alert config shared by EVERY holiday calendar the user has (one config, not
// one per country — a contact who wants a heads-up for holidays wants it for all
// of them). Same shape as the occasion prefs. Defaults to OFF: holidays are
// numerous, and silently filling the rolling reminder window with them would
// crowd out the user's own events.
const HOLIDAY_ALERTS_KEY = 'hc_holiday_alert_prefs';

// The built-in calendars the user may delete from the Calendars view (and add
// back via Add Calendar) — every default, including the "Other" group
// (Birthdays/Holidays/Weather).
export const DELETABLE_DEFAULT_IDS = [
  'activities', 'appointments', 'chores', 'recipes', 'maintenance', 'trips',
  'birthdays', 'weather',
];

// Holiday ids that existed when prefs were Canada-only (the HOL_KEY era).
// Used to migrate the legacy enabled-list to the disabled-list: any id NOT in
// this set was added later (other countries) and must default to enabled.
const LEGACY_CA_IDS = [
  'new-years-day', 'good-friday', 'easter-sunday', 'victoria-day', 'canada-day',
  'labour-day', 'truth-reconciliation', 'thanksgiving', 'remembrance-day',
  'christmas-day', 'boxing-day', 'valentines-day', 'st-patricks-day',
  'mothers-day', 'fathers-day', 'halloween', 'lunar-new-year', 'vaisakhi',
  'diwali', 'hanukkah', 'eid-al-fitr', 'eid-al-adha',
];

export interface CalendarDef {
  id: string;
  name: string;
  color: string;
  group: 'basic' | 'advanced';
}

// Mirrors CalendarsView.vue (superset of the events-list calendars).
export const CALENDARS: CalendarDef[] = [
  { id: 'activities', name: 'Activities', color: '#388E3C', group: 'basic' },
  { id: 'appointments', name: 'Appointments', color: '#1976D2', group: 'basic' },
  { id: 'birthdays', name: 'Occasions', color: '#E91E63', group: 'basic' },
  { id: 'weather', name: 'Weather', color: '#0288D1', group: 'basic' },
  { id: 'chores', name: 'Chores', color: '#F57C00', group: 'advanced' },
  { id: 'recipes', name: 'Meals', color: '#00897B', group: 'advanced' },
  { id: 'maintenance', name: 'Maintenance', color: '#1976D2', group: 'advanced' },
  { id: 'trips', name: 'Trips', color: '#5E35B1', group: 'advanced' },
];

// The audience groups every calendar list sections by, in their default order:
// HOUSEHOLD (built-ins + household-wide customs) → JUST ME → SHARED. The user
// can re-sequence them in Colors & Order (see useCalendarGroupOrder), and both
// the Calendars manager and Colors & Order render whatever they arrive at.
export type CalendarGroupKey = 'household' | 'justMe' | 'shared';
export const CALENDAR_GROUP_KEYS: CalendarGroupKey[] = ['household', 'justMe', 'shared'];

// A user-created calendar (Calendars → Add Calendar), server-backed via
// customCalendarsApi with AsyncStorage as the offline warm-start cache. `id`
// is the server record's `key` (`custom-<slug>`) — what events reference via
// calendarType. Sharing tiers: the whole household (supersedes `sharedWith`),
// specific household members (user ids), or contacts outside the household
// (emails; stored intent — no invitation flow yet). `mine` = created by this
// user; the creator manages sharing and deletion, while a housemate with Full
// Access may also edit the calendar's basics (name / color / alerts).
export interface CustomCalendar {
  id: string;
  // The creator's userId. Screens compare it against the household member list
  // to tell a housemate's calendar (basics editable at Full Access) from an
  // outside collaborator's (always read-only). Absent only on stale caches.
  ownerId?: string;
  name: string;
  color: string;
  // When off, events on this calendar never display alerts.
  alertsEnabled: boolean;
  sharedWithHousehold: boolean;
  // One access level for household-wide sharing; per-contact otherwise.
  householdAccess: CalendarAccess;
  sharedWith: { userId: string; access: CalendarAccess }[];
  sharedWithOutside: { email?: string; phone?: string; access: CalendarAccess }[];
  // ICS subscription source. Present => read-only subscribed calendar whose
  // events each device fetches/expands itself (lib/calendarFeeds) — they never
  // exist as server event rows.
  feedUrl?: string;
  // Present => read-only holiday calendar. Its events are the country's
  // holidays, computed on each device (see useHolidayCalendars); sharing the
  // record syncs this config so housemates show the same holidays.
  holiday?: { country: CountryCode; selectedRegions: string[]; disabledIds: string[] };
  mine: boolean;
  // This user's effective event permission (owner → 'full').
  access: CalendarAccess;
  // Set when this user re-keyed and is waiting on the owner to re-share (see
  // CustomCalendarRecord). The viewer shell reads these to keep showing
  // "Request sent" instead of an empty calendar after a sign-out.
  keyChangedAt?: string;
  accessRequestedAt?: string;
}

function fromRecord(r: CustomCalendarRecord): CustomCalendar {
  return {
    id: r.key,
    ownerId: r.userId ? String(r.userId) : undefined,
    name: r.name,
    color: r.color,
    alertsEnabled: r.alertsEnabled !== false,
    sharedWithHousehold: !!r.sharedWithHousehold,
    householdAccess: r.householdAccess === 'view' ? 'view' : 'full',
    sharedWith: r.sharedWith ?? [],
    sharedWithOutside: r.sharedWithOutside ?? [],
    feedUrl: r.feedUrl || undefined,
    holiday: r.holiday?.country
      ? {
          country: r.holiday.country as CountryCode,
          selectedRegions: r.holiday.selectedRegions ?? [],
          disabledIds: r.holiday.disabledIds ?? [],
        }
      : undefined,
    mine: !!r.mine,
    access: r.access === 'view' ? 'view' : 'full',
    keyChangedAt: r.keyChangedAt || undefined,
    accessRequestedAt: r.accessRequestedAt || undefined,
  };
}

// Which audience group a custom calendar belongs to: Household (shared with
// everyone), Shared (specific members / outside contacts, incl. calendars
// shared TO us), or Just me (no sharing at all). One definition, because the
// Calendars manager and Colors & Order MUST section identically — a calendar
// that sits under SHARED in one and JUST ME in the other makes the order the
// user set in Colors & Order look like it did nothing.
export function calendarGroupOf(cal: CustomCalendar): CalendarGroupKey {
  if (cal.sharedWithHousehold) return 'household';
  if (!cal.mine || cal.sharedWith.length > 0 || cal.sharedWithOutside.length > 0) return 'shared';
  return 'justMe';
}

// Palette offered wherever the user picks a calendar color (color editor,
// Add Calendar).
export const COLOR_PRESETS = [
  '#1976D2', '#0288D1', '#00ACC1', '#00897B', '#43A047', '#388E3C',
  '#F9A825', '#F57C00', '#D32F2F', '#C2185B', '#E91E63', '#8E24AA',
  '#7B1FA2', '#5E35B1', '#3949AB', '#546E7A', '#6D4C41', '#455A64',
];

const ALL_HOLIDAY_IDS = getAllHolidayIds();

// A per-country holiday calendar the user added (Calendars → Add Calendar → a
// holiday calendar). Device-local: its holidays are computed client-side from
// lib/holidays, so nothing is server-backed. `id` is `holiday-<country>` and is
// what synthesized holiday items reference via calendarType.
//
// National (statutory) holidays are always shown. Provincial/state holidays are
// opt-IN by subdivision: `selectedRegions` holds the region names (matching
// HolidayDef.region) whose holidays are included — pick one or many. Cultural
// and religious holidays are opt-OUT per holiday via `disabledIds`.
export interface HolidayCalendar {
  id: string;
  country: CountryCode;
  name: string;
  color: string;
  selectedRegions: string[];
  disabledIds: string[];
}

// The stable calendar id for a country's holidays.
export function holidayCalendarId(country: CountryCode): string {
  return `holiday-${country}`;
}

// Default accent color per country's holiday calendar (CA keeps the legacy red).
const HOLIDAY_CALENDAR_COLORS: Record<CountryCode, string> = {
  CA: '#D32F2F',
  US: '#1565C0',
  GB: '#6A1B9A',
  AU: '#00838F',
};

// Default name + color for a new holiday calendar (seeds the create form).
export function holidayCalendarSeed(country: CountryCode): { name: string; color: string } {
  return { name: holidayCalendarName(country), color: HOLIDAY_CALENDAR_COLORS[country] };
}

function makeHolidayCalendar(
  country: CountryCode,
  disabledIds: string[] = [],
  selectedRegions: string[] = []
): HolidayCalendar {
  return {
    id: holidayCalendarId(country),
    country,
    name: holidayCalendarName(country),
    color: HOLIDAY_CALENDAR_COLORS[country],
    selectedRegions,
    disabledIds,
  };
}

// Enabled holiday ids for a calendar, in the shape getHolidays() wants:
// national holidays are always on; provincial/state holidays only for the
// selected regions; cultural/religious on unless individually disabled.
export function holidayEnabledIds(cal: HolidayCalendar): string[] {
  const regions = new Set(cal.selectedRegions);
  const disabled = new Set(cal.disabledIds);
  const out: string[] = [];
  for (const d of getHolidayDefs(cal.country)) {
    if (d.group === 'statutory') out.push(d.id);
    else if (d.group === 'regional') {
      if (d.region && regions.has(d.region)) out.push(d.id);
    } else if (!disabled.has(d.id)) out.push(d.id);
  }
  return out;
}

// Default color per calendar id (the source of truth for the picker's reset).
export const DEFAULT_CALENDAR_COLORS: Record<string, string> = Object.fromEntries(
  CALENDARS.map((c) => [c.id, c.color])
);

type VisMap = Record<string, boolean>;
type ColorMap = Record<string, string>;

// The month grid's display density. `details` (event chips with title + time) is
// the default and matches the pre-switcher behavior.
export type MonthDensity = 'compact' | 'stacked' | 'details' | 'list';
const DEFAULT_DENSITY: MonthDensity = 'details';
const DENSITIES: MonthDensity[] = ['compact', 'stacked', 'details', 'list'];

// The day view's display mode: hour-grid over one day, hour-grid over two days,
// or the multi-day agenda list.
export type DayViewMode = 'single' | 'multi' | 'list';
const DEFAULT_DAY_VIEW: DayViewMode = 'single';
const DAY_VIEWS: DayViewMode[] = ['single', 'multi', 'list'];

// Calendar-level alert config for the Occasions calendar. `offsets` are days
// before the occasion (0 = the day of); `time` is the wall-clock `HH:mm` both
// alerts fire at. Defaults: noon on the day AND two weeks before.
export interface OccasionAlertPrefs { offsets: number[]; time: string }
const DEFAULT_OCCASION_ALERTS: OccasionAlertPrefs = { offsets: [0, 14], time: '12:00' };

// Calendar-level alert config shared by every holiday calendar. Same shape and
// slots as the occasion prefs; defaults to no alerts at all (see the key's note
// above), with 9am — the app's day-based default — as the time a first alert
// lands on.
export interface HolidayAlertPrefs { offsets: number[]; time: string }
const DEFAULT_HOLIDAY_ALERTS: HolidayAlertPrefs = { offsets: [], time: '09:00' };

// ── In-memory state + subscribers ───────────────────────────────────────────
let visState: VisMap | null = null;
// Device-local holiday calendars found at load, awaiting one-time upload to the
// server (see refreshCustomCalendars). Holiday calendars are now derived from
// customState — this only feeds the migration.
let pendingLocalHolidayCals: HolidayCalendar[] = [];
// True when pendingLocalHolidayCals is the FRESH-INSTALL seed (not real legacy
// data): the seed was minted by us this session, so it's also safe to
// auto-select the home province/state on it after upload.
let freshHolidaySeed = false;
let colorOverrideState: ColorMap = {}; // sparse — only user overrides
let orderState: string[] | null = null; // sparse — ids the user reordered
// sparse — group keys the user re-sequenced; unlisted keys trail in natural order
let groupOrderState: CalendarGroupKey[] | null = null;
let customState: CustomCalendar[] | null = null;
// Whether refreshCustomCalendars() has completed once since sign-in — the only
// point at which an empty list means "none" rather than "not loaded yet".
let customServerLoaded = false;
let deletedDefaultsState: string[] | null = null;
let defaultAlertsOffState: string[] | null = null;
let archivedState: string[] | null = null;
let densityState: MonthDensity | null = null;
let dayViewState: DayViewMode | null = null;
let occasionAlertState: OccasionAlertPrefs | null = null;
let holidayAlertState: HolidayAlertPrefs | null = null;
// Whether the effective color map is final enough to PAINT with — see
// markPrefsReady / useCalendarPrefsReady. Distinct from `loaded` (the cache
// read finished): on a device with no cached arrangement it also waits for the
// account's first server pass, because there the cache holds nothing to paint.
let prefsReady = false;
const visSubs = new Set<() => void>();
const colorSubs = new Set<() => void>();
const orderSubs = new Set<() => void>();
const groupOrderSubs = new Set<() => void>();
const customSubs = new Set<() => void>();
const deletedSubs = new Set<() => void>();
const defaultAlertsSubs = new Set<() => void>();
const archivedSubs = new Set<() => void>();
const densitySubs = new Set<() => void>();
const dayViewSubs = new Set<() => void>();
const occasionAlertSubs = new Set<() => void>();
const holidayAlertSubs = new Set<() => void>();
const readySubs = new Set<() => void>();
let loaded = false;

// Best-effort country from the device locale (e.g. "en-CA" → CA). Only used
// until the user picks a country explicitly; falls back to the United States.
function detectCountry(): CountryCode {
  try {
    const locale = Intl.DateTimeFormat().resolvedOptions().locale || '';
    const region = locale.split('-').find((part) => /^[A-Z]{2}$/.test(part));
    if (region && COUNTRIES.some((c) => c.code === region)) return region as CountryCode;
  } catch {}
  return DEFAULT_COUNTRY;
}

// Holiday calendars are server-backed CustomCalendars carrying a `holiday`
// config; each device computes their dates locally (see getHolidays). Derived
// from customState so sharing, color, and visibility come for free.
function holidayCalFromCustom(c: CustomCalendar): HolidayCalendar | null {
  if (!c.holiday) return null;
  return {
    id: c.id,
    country: c.holiday.country,
    name: c.name,
    color: c.color,
    selectedRegions: c.holiday.selectedRegions,
    disabledIds: c.holiday.disabledIds,
  };
}
function deriveHolidayCals(): HolidayCalendar[] {
  return (customState ?? [])
    .map(holidayCalFromCustom)
    .filter((c): c is HolidayCalendar => c !== null);
}

// Exported for Places autocomplete biasing (lib/placeBias.ts), which uses the
// holiday country as its coarse locality fallback: the first added holiday
// calendar's country, else the device locale.
export function effectiveCountry(): CountryCode {
  return deriveHolidayCals()[0]?.country ?? detectCountry();
}

// Derive the disabled-list from a legacy CA-era enabled-list (or null when
// there is no legacy data). Only ids that existed back then can be disabled;
// ids added since (other countries' holidays) always default to enabled.
// Exported for tests.
export function migrateLegacyEnabledList(legacyEnabled: unknown): string[] | null {
  if (!Array.isArray(legacyEnabled)) return null;
  const enabled = new Set(legacyEnabled);
  return LEGACY_CA_IDS.filter((id) => !enabled.has(id));
}

// Merge overrides over defaults into a full id→color map.
function mergedColors(): ColorMap {
  const out: ColorMap = { ...DEFAULT_CALENDAR_COLORS };
  for (const id of Object.keys(colorOverrideState)) out[id] = colorOverrideState[id];
  return out;
}

// Push the effective override map (custom calendar colors + user overrides)
// into lib/calendar's colorOf, so event chips/bars/dots resolve custom
// calendars everywhere the built-ins already do.
function syncColorOverrides() {
  const seeded: ColorMap = {};
  // Custom calendars — subscriptions and holiday calendars included — carry
  // their own color, so colorOf resolves them everywhere; user overrides
  // (colorOverrideState) still win.
  for (const c of customState ?? []) seeded[c.id] = c.color;
  applyCalendarColorOverrides({ ...seeded, ...colorOverrideState });
}

function defaultVis(): VisMap {
  return Object.fromEntries(CALENDARS.map((c) => [c.id, true]));
}

// One-time: the built-in trips calendar was renamed from the id `vacations` to
// `trips`. Remap that id anywhere it's stored so a user's existing visibility,
// color, order, deletion, and alert prefs carry over instead of resetting to
// the default. Runs before the reads below so they see the migrated data.
async function migrateVacationsToTrips() {
  try {
    if (await AsyncStorage.getItem(TRIPS_RENAME_KEY)) return;
    // Object maps keyed by calendar id (visibility, color overrides).
    for (const key of [VIS_KEY, COLORS_KEY]) {
      const raw = await AsyncStorage.getItem(key);
      if (!raw) continue;
      const obj = JSON.parse(raw);
      if (obj && typeof obj === 'object' && !Array.isArray(obj) && 'vacations' in obj) {
        if (!('trips' in obj)) obj.trips = obj.vacations;
        delete obj.vacations;
        await AsyncStorage.setItem(key, JSON.stringify(obj));
      }
    }
    // Arrays of calendar ids (order, deleted defaults, muted-alert defaults).
    for (const key of [ORDER_KEY, DELETED_DEFAULTS_KEY, DEFAULT_ALERTS_OFF_KEY]) {
      const raw = await AsyncStorage.getItem(key);
      if (!raw) continue;
      const arr = JSON.parse(raw);
      if (Array.isArray(arr) && arr.includes('vacations')) {
        const next = arr.map((id) => (id === 'vacations' ? 'trips' : id));
        await AsyncStorage.setItem(key, JSON.stringify(next));
      }
    }
    await AsyncStorage.setItem(TRIPS_RENAME_KEY, '1');
  } catch {
    // Best-effort; leave the flag unset so the next launch retries.
  }
}

// Everything here is ACCOUNT state cached on the device, not device state:
// which calendars exist, who they're shared with, their colors/order/
// visibility. None of it is scoped by user, so signing out must drop it — two
// bugs otherwise, both seen in the wild:
//   - the next account paints the PREVIOUS one's calendars from cache until the
//     server refresh lands (a viewer signing in saw "No shared calendars yet",
//     because the stale rows were the other account's own `mine: true`
//     calendars and the shell only shows `mine: false`; an owner signing back
//     in saw their built-ins missing for the same reason, inverted);
//   - it leaks calendar names, colors and the outside-share addresses of one
//     account to the next on a shared device.
// Mirrors the replica/cursor wipe in the auth store's logout, and is called
// from it. Marking `loaded = false` re-arms ensureLoaded for the next session.
//
// Because the wipe is permanent, anything the USER chose here needs a durable
// home on the account or the wipe is the end of it: the calendars themselves
// have one (their server records), the alert configs have one (User.
// occasionAlerts / .holidayAlerts), and the arrangement — colors, order,
// visibility, deleted built-ins, muted alerts — now has one too
// (User.calendarPrefs; see hydrateAccountPrefsFromServer). Adding a new
// user-facing pref to this list without a server counterpart re-creates the
// bug: it silently reverts to its default on the next sign-in. The two view
// modes (DENSITY_KEY, DAY_VIEW_KEY) are the deliberate exception — which layout
// this device last displayed is device state, like a scroll position.
const ACCOUNT_KEYS = [
  VIS_KEY, HOL_KEY, HOL_DISABLED_KEY, HOL_COUNTRY_KEY, HOL_CALS_KEY, HOL_MIGRATED_KEY,
  COLORS_KEY, ORDER_KEY, GROUP_ORDER_KEY, CUSTOM_KEY, CUSTOM_SYNCED_KEY, DELETED_DEFAULTS_KEY,
  DEFAULT_ALERTS_OFF_KEY, ARCHIVED_KEY, DENSITY_KEY, DAY_VIEW_KEY, OCCASION_ALERTS_KEY,
  HOLIDAY_ALERTS_KEY,
];

export async function resetCalendarPrefs(): Promise<void> {
  loaded = false;
  prefsReady = false;
  customState = null;
  customServerLoaded = false;
  visState = null;
  colorOverrideState = {};
  orderState = null;
  groupOrderState = null;
  deletedDefaultsState = null;
  defaultAlertsOffState = null;
  archivedState = null;
  densityState = null;
  dayViewState = null;
  occasionAlertState = null;
  holidayAlertState = null;
  // Also invalidates any hydration still in flight, so the account being signed
  // OUT of can't land its alert configs or its arrangement on the next one.
  alertPrefsEditSeq++;
  calPrefsEditSeq++;
  pendingLocalHolidayCals = [];
  freshHolidaySeed = false;
  // Repaint every subscriber against the cleared state, so nothing keeps
  // rendering the signed-out account's calendars.
  visSubs.forEach((fn) => fn());
  colorSubs.forEach((fn) => fn());
  orderSubs.forEach((fn) => fn());
  groupOrderSubs.forEach((fn) => fn());
  customSubs.forEach((fn) => fn());
  deletedSubs.forEach((fn) => fn());
  defaultAlertsSubs.forEach((fn) => fn());
  archivedSubs.forEach((fn) => fn());
  densitySubs.forEach((fn) => fn());
  dayViewSubs.forEach((fn) => fn());
  occasionAlertSubs.forEach((fn) => fn());
  holidayAlertSubs.forEach((fn) => fn());
  readySubs.forEach((fn) => fn());
  await AsyncStorage.multiRemove(ACCOUNT_KEYS).catch(() => {});
}

// ── First-paint readiness ───────────────────────────────────────────────────
// Every calendar surface resolves its colors through this module, and until
// the load below lands `colorOf`/`useCalendarColors` answer with the app
// DEFAULTS. Painting first and recoloring after is what the user sees as
// "the calendar comes up in the wrong colors for a second" — so the app holds
// its splash until this flips (RootNavigator), and the first frame of the grid
// is already the user's arrangement.
//
// Two ways to be ready, because there are two sources:
//   - the device cache (the common case, a warm launch) — ready as soon as the
//     single multiGet below resolves;
//   - the ACCOUNT (User.calendarPrefs + the custom-calendar list), when this
//     device has no cached arrangement at all. That is exactly the first launch
//     after a sign-in, where sign-out wiped ACCOUNT_KEYS: the cache holds
//     nothing, so waiting on the cache alone would still paint defaults and
//     recolor when the fetch lands. Capped (FIRST_PAINT_SERVER_MS) so a slow
//     or dead network costs a bounded wait, never a stuck splash.
const FIRST_PAINT_SERVER_MS = 2000;

// Whether the device already holds the account's arrangement, i.e. whether the
// color map the cache read produced can be painted as-is. `custom` counts on
// its own: custom/subscribed/holiday calendars carry their own color, and its
// cache is written on every refresh (even for an empty list), so its presence
// means this account has loaded here before. Exported for tests.
export function arrangementCachedOnDevice(rawColors: string | null, rawCustom: string | null): boolean {
  return rawColors !== null || rawCustom !== null;
}

function markPrefsReady() {
  if (prefsReady) return;
  prefsReady = true;
  readySubs.forEach((fn) => fn());
}

// The keys ensureLoaded reads, fetched in ONE AsyncStorage round trip. Reading
// them one `await getItem` at a time (as this did) is ~15 sequential bridge
// hops before anything can paint — the other half of the wrong-color flash,
// and the reason the load didn't finish inside the splash it now gates.
const LOAD_KEYS = [
  VIS_KEY, HOL_MIGRATED_KEY, HOL_CALS_KEY, HOL_COUNTRY_KEY, HOL_DISABLED_KEY, HOL_KEY,
  COLORS_KEY, ORDER_KEY, GROUP_ORDER_KEY, DELETED_DEFAULTS_KEY, DEFAULT_ALERTS_OFF_KEY,
  OCCASION_ALERTS_KEY, HOLIDAY_ALERTS_KEY, CUSTOM_KEY, DENSITY_KEY, DAY_VIEW_KEY, ARCHIVED_KEY,
];

async function readLoadKeys(): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = Object.fromEntries(LOAD_KEYS.map((k) => [k, null]));
  try {
    for (const [key, value] of await AsyncStorage.multiGet(LOAD_KEYS)) out[key] = value ?? null;
  } catch {
    // Storage unavailable — every key reads as absent and the defaults stand.
  }
  return out;
}

async function ensureLoaded() {
  if (loaded) return;
  loaded = true;
  // Runs first: it REWRITES some of the keys below, so the read has to see the
  // migrated data.
  await migrateVacationsToTrips();
  const raw = await readLoadKeys();
  try {
    const rawVis = raw[VIS_KEY];
    const saved: VisMap = rawVis ? JSON.parse(rawVis) : {};
    const vis = defaultVis();
    // If saved predates the holidays calendar, keep all visible (matches web).
    // Copy every saved id (not just built-ins) so custom calendars keep their
    // visibility; stale ids are harmless — only the calendar lists iterate.
    if ('canadian-holidays' in saved) {
      for (const id of Object.keys(saved)) vis[id] = saved[id];
    }
    visState = vis;
  } catch {
    visState = defaultVis();
  }
  // Collect any device-local holiday calendars as the migration source (they're
  // uploaded as server-backed CustomCalendars by refreshCustomCalendars). A
  // stored empty array is respected (the user removed their holidays); only a
  // truly-absent key seeds the detected country.
  try {
    if (raw[HOL_MIGRATED_KEY]) {
      pendingLocalHolidayCals = [];
    } else {
      const rawCals = raw[HOL_CALS_KEY];
      if (rawCals) {
        const parsed = JSON.parse(rawCals);
        pendingLocalHolidayCals = (Array.isArray(parsed) ? parsed : [])
          .filter((c: any) => c && COUNTRIES.some((cc) => cc.code === c.country))
          .map((c: any): HolidayCalendar => ({
            id: c.id || holidayCalendarId(c.country),
            country: c.country,
            name: c.name || holidayCalendarName(c.country),
            color: c.color || HOLIDAY_CALENDAR_COLORS[c.country as CountryCode],
            selectedRegions: Array.isArray(c.selectedRegions) ? c.selectedRegions : [],
            disabledIds: Array.isArray(c.disabledIds) ? c.disabledIds : [],
          }));
      } else {
        // Pre-per-country install: migrate the single global Holidays calendar
        // (or seed one for the detected country on a fresh install).
        let country: CountryCode = detectCountry();
        const rawCountry = raw[HOL_COUNTRY_KEY];
        if (COUNTRIES.some((c) => c.code === rawCountry)) country = rawCountry as CountryCode;
        let legacyDisabled: string[] = [];
        try {
          const rawDisabled = raw[HOL_DISABLED_KEY];
          if (rawDisabled) legacyDisabled = JSON.parse(rawDisabled);
          else {
            const rawHol = raw[HOL_KEY];
            legacyDisabled = migrateLegacyEnabledList(rawHol ? JSON.parse(rawHol) : null) ?? [];
          }
        } catch {}
        const countryIds = new Set(getCountryHolidayIds(country));
        const scopedDisabled = (Array.isArray(legacyDisabled) ? legacyDisabled : []).filter((id) =>
          countryIds.has(id)
        );
        const seeded = makeHolidayCalendar(country, scopedDisabled);
        // Carry the old single-Holidays visibility onto the seed's id so the
        // migration preserves a hidden state.
        if (visState && LEGACY_HOLIDAY_ID in visState) {
          visState = { ...visState, [seeded.id]: visState[LEGACY_HOLIDAY_ID] };
          AsyncStorage.setItem(VIS_KEY, JSON.stringify(visState)).catch(() => {});
        }
        pendingLocalHolidayCals = [seeded];
        freshHolidaySeed = true;
      }
    }
  } catch {
    pendingLocalHolidayCals = [];
  }
  try {
    const rawCol = raw[COLORS_KEY];
    colorOverrideState = rawCol ? JSON.parse(rawCol) : {};
  } catch {
    colorOverrideState = {};
  }
  try {
    const rawOrder = raw[ORDER_KEY];
    const parsedOrder = rawOrder ? JSON.parse(rawOrder) : [];
    orderState = Array.isArray(parsedOrder) ? parsedOrder.filter((id: unknown) => typeof id === 'string') : [];
  } catch {
    orderState = [];
  }
  try {
    const rawGroups = raw[GROUP_ORDER_KEY];
    groupOrderState = cleanGroupOrder(rawGroups ? JSON.parse(rawGroups) : []) ?? [];
  } catch {
    groupOrderState = [];
  }
  try {
    const rawDeleted = raw[DELETED_DEFAULTS_KEY];
    const parsedDeleted = rawDeleted ? JSON.parse(rawDeleted) : [];
    deletedDefaultsState = Array.isArray(parsedDeleted)
      ? parsedDeleted.filter((id: string) => DELETABLE_DEFAULT_IDS.includes(id))
      : [];
  } catch {
    deletedDefaultsState = [];
  }
  try {
    const rawAlertsOff = raw[DEFAULT_ALERTS_OFF_KEY];
    const parsedAlertsOff = rawAlertsOff ? JSON.parse(rawAlertsOff) : [];
    defaultAlertsOffState = Array.isArray(parsedAlertsOff)
      ? parsedAlertsOff.filter((id: string) => DELETABLE_DEFAULT_IDS.includes(id))
      : [];
  } catch {
    defaultAlertsOffState = [];
  }
  try {
    const rawArchived = raw[ARCHIVED_KEY];
    const parsedArchived = rawArchived ? JSON.parse(rawArchived) : [];
    archivedState = cleanIdList(parsedArchived) ?? [];
  } catch {
    archivedState = [];
  }
  try {
    const rawOcc = raw[OCCASION_ALERTS_KEY];
    const parsedOcc = rawOcc ? JSON.parse(rawOcc) : null;
    occasionAlertState = parsedOcc && Array.isArray(parsedOcc.offsets) && typeof parsedOcc.time === 'string'
      ? { offsets: parsedOcc.offsets.filter((n: unknown) => typeof n === 'number'), time: parsedOcc.time }
      : { ...DEFAULT_OCCASION_ALERTS };
  } catch {
    occasionAlertState = { ...DEFAULT_OCCASION_ALERTS };
  }
  try {
    const rawHol = raw[HOLIDAY_ALERTS_KEY];
    const parsedHol = rawHol ? JSON.parse(rawHol) : null;
    holidayAlertState = parsedHol && Array.isArray(parsedHol.offsets) && typeof parsedHol.time === 'string'
      ? { offsets: parsedHol.offsets.filter((n: unknown) => typeof n === 'number'), time: parsedHol.time }
      : { ...DEFAULT_HOLIDAY_ALERTS };
  } catch {
    holidayAlertState = { ...DEFAULT_HOLIDAY_ALERTS };
  }
  try {
    const rawCustom = raw[CUSTOM_KEY];
    const parsed = rawCustom ? JSON.parse(rawCustom) : [];
    // Older caches predate household/outside sharing, server backing, and
    // access levels — normalize legacy shapes (plain id/email arrays) and
    // default the missing fields (local-only calendars were this user's).
    customState = (Array.isArray(parsed) ? parsed : []).map((c: any): CustomCalendar => ({
      ...c,
      sharedWithHousehold: c.sharedWithHousehold ?? false,
      householdAccess: c.householdAccess === 'view' ? 'view' : 'full',
      sharedWith: (c.sharedWith ?? []).map((m: any) => (m && m.userId ? m : { userId: m, access: 'full' })),
      sharedWithOutside: (c.sharedWithOutside ?? []).map((o: any) => (o && (o.email || o.phone) ? o : { email: o, access: 'view' })),
      mine: c.mine ?? true,
      access: c.access === 'view' ? 'view' : 'full',
    }));
  } catch {
    customState = [];
  }
  try {
    const rawDensity = raw[DENSITY_KEY];
    densityState = DENSITIES.includes(rawDensity as MonthDensity)
      ? (rawDensity as MonthDensity)
      : DEFAULT_DENSITY;
  } catch {
    densityState = DEFAULT_DENSITY;
  }
  try {
    const rawDayView = raw[DAY_VIEW_KEY];
    dayViewState = DAY_VIEWS.includes(rawDayView as DayViewMode)
      ? (rawDayView as DayViewMode)
      : DEFAULT_DAY_VIEW;
  } catch {
    dayViewState = DEFAULT_DAY_VIEW;
  }
  syncColorOverrides();
  visSubs.forEach((fn) => fn());
  colorSubs.forEach((fn) => fn());
  orderSubs.forEach((fn) => fn());
  groupOrderSubs.forEach((fn) => fn());
  customSubs.forEach((fn) => fn());
  deletedSubs.forEach((fn) => fn());
  defaultAlertsSubs.forEach((fn) => fn());
  archivedSubs.forEach((fn) => fn());
  densitySubs.forEach((fn) => fn());
  dayViewSubs.forEach((fn) => fn());
  occasionAlertSubs.forEach((fn) => fn());
  holidayAlertSubs.forEach((fn) => fn());
  // The cache painted instantly; now pull the server truth (incl. calendars
  // housemates shared with us) in the background — and, for the arrangement and
  // the alert configs, the account settings the cache above only mirrors (see
  // hydrateAccountPrefsFromServer).
  const firstServerPass = Promise.all([
    refreshCustomCalendars(),
    hydrateAccountPrefsFromServer(),
  ]);
  if (arrangementCachedOnDevice(raw[COLORS_KEY], raw[CUSTOM_KEY])) {
    // The cache IS the arrangement — paint now; the pass above only corrects it
    // (another device's edit), which is not a first-paint concern.
    markPrefsReady();
  } else {
    // Nothing cached (the first launch after a sign-in): the account is the only
    // source of the colors, so give the pass a bounded moment to land before
    // painting rather than showing defaults and recoloring a second later.
    let cap: ReturnType<typeof setTimeout>;
    void Promise.race([
      firstServerPass,
      new Promise((resolve) => { cap = setTimeout(resolve, FIRST_PAINT_SERVER_MS); }),
    ])
      .then(markPrefsReady, markPrefsReady)
      .finally(() => clearTimeout(cap));
  }
}

// Re-arm the load after an IN-SESSION wipe. resetCalendarPrefs drops `loaded`
// and `prefsReady`, and `prefsReady` is what the RootNavigator holds its splash
// on — but the ready hook only restarts ensureLoaded when its signed-in gate
// flips (the sign-out → sign-in case). A wipe that happens while the user STAYS
// signed in (the household-changed teardown: join, leave, removal, re-key) must
// therefore call this after resetting, or nothing ever marks the prefs ready
// again and the splash holds forever. Reads the now-empty cache, pulls the
// server truth (the current household's calendars + the account arrangement),
// and marks ready within the bounded first-paint wait.
export function reloadCalendarPrefs(): Promise<void> {
  return ensureLoaded();
}

// Write the visibility map to the device cache AND the account. Every mutation
// the USER makes to visibility goes through here — the map is account state
// (see calendarPrefs), so a cache-only write is lost at the next sign-out.
// The two one-time migrations that rewrite the map (the legacy single-Holidays
// id, and the holiday-calendar upload) deliberately don't: they're local cache
// repairs, and pushing from them would make an in-flight hydration read its own
// response as stale.
function saveVis() {
  AsyncStorage.setItem(VIS_KEY, JSON.stringify(visState)).catch(() => {});
  pushCalendarPrefs();
}

// Persist + broadcast a new custom-calendar list (cache and color plumbing).
function commitCustom(next: CustomCalendar[]) {
  const changed = JSON.stringify(customState) !== JSON.stringify(next);
  customState = next;
  AsyncStorage.setItem(CUSTOM_KEY, JSON.stringify(next)).catch(() => {});
  syncColorOverrides();
  customSubs.forEach((fn) => fn());
  colorSubs.forEach((fn) => fn());
  // The assembled calendar EMBEDS this list: loadCalendarWindowSources
  // snapshots `accessibleCustomIds` into the ['calendar','sources'] /
  // ['viewer','sources'] results and the expansion chokepoint filters
  // custom-calendar events from that snapshot. A sources fetch that ran before
  // this session's server refresh landed therefore dropped EVERY custom
  // calendar's events (and hooks re-rendering against the same snapshot can't
  // restore them) — refetch on a real change so the grid repaints itself
  // instead of waiting for an unrelated invalidation. No-change commits (the
  // steady-state refresh echo) skip it, which also keeps the
  // invalidate → refetch → revalidate path from cycling.
  if (changed) {
    const { queryClient } = require('./queryClient') as typeof import('./queryClient');
    queryClient.invalidateQueries({ queryKey: ['calendar'] });
    queryClient.invalidateQueries({ queryKey: ['viewer'] });
  }
}

// Replace the cached list with the server's. One-time migration: calendars
// created on this device before server backing exist only in the cache, so
// upload any the server doesn't know about, then mark the device synced.
export async function refreshCustomCalendars(): Promise<void> {
  try {
    const { data } = await customCalendarsApi.list();
    if (!(await AsyncStorage.getItem(CUSTOM_SYNCED_KEY))) {
      const serverKeys = new Set(data.map((r) => r.key));
      for (const c of customState ?? []) {
        if (serverKeys.has(c.id)) continue;
        try {
          const res = await customCalendarsApi.create({
            key: c.id,
            name: c.name,
            color: c.color,
            alertsEnabled: c.alertsEnabled,
            sharedWithHousehold: c.sharedWithHousehold ?? false,
            householdAccess: c.householdAccess ?? 'full',
            sharedWith: c.sharedWith ?? [],
            sharedWithOutside: c.sharedWithOutside ?? [],
            feedUrl: c.feedUrl,
          });
          data.push(res.data);
        } catch {} // leave unsynced; retried next refresh until the flag is set
      }
      AsyncStorage.setItem(CUSTOM_SYNCED_KEY, '1').catch(() => {});
    }
    // One-time: upload device-local holiday calendars as server-backed records
    // so they gain sharing/color and reach housemates. Dedupe by country.
    // The key of a holiday calendar the FRESH-INSTALL seed just uploaded (vs a
    // real legacy migration) — the one calendar it's safe to auto-region below.
    let seededKey: string | null = null;
    if (!(await AsyncStorage.getItem(HOL_MIGRATED_KEY))) {
      const serverCountries = new Set(
        data.filter((r) => r.holiday?.country).map((r) => r.holiday!.country)
      );
      let visChanged = false;
      for (const h of pendingLocalHolidayCals) {
        if (serverCountries.has(h.country)) continue;
        try {
          const key = `custom-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
          if (freshHolidaySeed) seededKey = key;
          const res = await customCalendarsApi.create({
            key,
            name: h.name,
            color: h.color,
            alertsEnabled: true,
            sharedWithHousehold: false,
            householdAccess: 'full',
            sharedWith: [],
            sharedWithOutside: [],
            holiday: { country: h.country, selectedRegions: h.selectedRegions, disabledIds: h.disabledIds },
          });
          data.push(res.data);
          serverCountries.add(h.country);
          // Carry the local calendar's hidden state onto the new key.
          if (visState && visState[h.id] === false) {
            visState = { ...visState, [res.data.key]: false };
            visChanged = true;
          }
        } catch {} // leave for the next refresh; guard stays unset
      }
      if (visChanged) AsyncStorage.setItem(VIS_KEY, JSON.stringify(visState)).catch(() => {});
      AsyncStorage.setItem(HOL_MIGRATED_KEY, '1').catch(() => {});
      pendingLocalHolidayCals = [];
      if (visChanged) visSubs.forEach((fn) => fn());
    }
    commitCustom(data.map(fromRecord));
    // The server list has landed at least once this session: only now is an
    // empty list the TRUTH rather than "not fetched yet". Surfaces that render
    // a definitive "nothing here" (the free-viewer shell) gate on this, so a
    // cold start shows a loading state instead of a wrong verdict.
    customServerLoaded = true;
    customSubs.forEach((fn) => fn());
    // Fresh install (first run): the seed above added the detected country's
    // holiday calendar bare — now preselect the home province/state when the
    // saved address already makes it derivable (usually the address comes
    // later; the AccountScreen save hook handles that case). Only the calendar
    // the seed itself minted is touched, so no user choice can be overridden.
    // Lazy require: homeRegion pulls in lib/e2ee (native crypto), which this
    // module must not load at import time (it's imported by pure-JS tests).
    if (seededKey) {
      freshHolidaySeed = false;
      const seeded = (customState ?? []).find((c) => c.id === seededKey);
      const { detectHomeRegion } = require('./homeRegion') as typeof import('./homeRegion');
      const home = await detectHomeRegion();
      if (seeded?.holiday && home?.country === seeded.holiday.country && home.region) {
        patchHolidayConfigLocal(seededKey, { selectedRegions: [home.region] });
      }
    }
  } catch {
    // Offline / signed out — keep the cache; the next refresh retries.
  }
}

// ── Account-backed prefs: the truth is the account, the device holds a cache ─
// The Occasions and holiday alert configs are ACCOUNT settings (User.
// occasionAlerts / .holidayAlerts, carried on `/settings`), with the two
// AsyncStorage keys above as their warm cache. They have to be: the cache is
// account state, so sign-out wipes it with the rest of ACCOUNT_KEYS — which
// meant a user who set holiday alerts, backed out of every screen, and later
// signed out and back in found them off again, with nothing left to restore
// them from. The server copy also carries the settings to a second device.
//
// The calendar ARRANGEMENT (User.calendarPrefs) is the same story and was fixed
// the same way: recoloring the Chores calendar, reordering the list, hiding a
// calendar or deleting a built-in wrote only to AsyncStorage, so the sign-out
// wipe reverted every one of them to the app defaults on the next sign-in.
//
// Sanitize a config off the wire — the same normalisation the setters apply, so
// a hand-edited or legacy value can't schedule nonsense. Returns null when the
// account has none stored (never configured).
function normalizeAlertPrefs(value: unknown, fallbackTime: string): AlertPrefsShape | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as { offsets?: unknown; time?: unknown };
  if (!Array.isArray(raw.offsets)) return null;
  const offsets = [...new Set(
    raw.offsets.filter((n): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0)
  )].sort((a, b) => a - b);
  const time = typeof raw.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(raw.time)
    ? raw.time
    : fallbackTime;
  return { offsets, time };
}

type AlertPrefsShape = { offsets: number[]; time: string };
const samePrefs = (a: AlertPrefsShape | null, b: AlertPrefsShape | null) =>
  JSON.stringify(a) === JSON.stringify(b);

// Bumped by every local edit to either config, so an in-flight hydration can
// tell that what it fetched is already stale (see hydrateAccountPrefsFromServer).
let alertPrefsEditSeq = 0;
// The same guard for the calendar arrangement, counted separately: recoloring
// a calendar while the fetch is in flight must not also stop the account's
// alert configs from landing (and vice versa).
let calPrefsEditSeq = 0;

// The device's current arrangement, in the shape `/settings` carries. Sparse by
// construction: only deviations from the app defaults appear, so a calendar the
// user never touched isn't mentioned and one added later takes the defaults.
function calendarPrefsPayload(): CalendarPrefsPayload {
  const vis = visState ?? {};
  return {
    colors: { ...colorOverrideState },
    order: [...(orderState ?? [])],
    groupOrder: [...(groupOrderState ?? [])],
    // Visible is the default, so only the calendars turned OFF are carried.
    hidden: Object.keys(vis).filter((id) => vis[id] === false),
    deletedDefaults: [...(deletedDefaultsState ?? [])],
    alertsOff: [...(defaultAlertsOffState ?? [])],
    archived: [...(archivedState ?? [])],
  };
}

// Persist the arrangement to the account. Every setter that changes colors,
// order, visibility, deleted built-ins or muted alerts calls this — the
// AsyncStorage write beside it is only the warm cache. Best-effort: offline,
// the cache still reflects the change and the next edit re-uploads the whole
// arrangement (the payload is absolute, not a delta, so a dropped push can't
// leave the account holding a half-applied state).
function pushCalendarPrefs() {
  calPrefsEditSeq++;
  settingsApi.update({ calendarPrefs: calendarPrefsPayload() }).catch(() => {});
}

// Sanitize a list of calendar ids off the wire.
function cleanIdList(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return value.filter((id): id is string => typeof id === 'string' && !!id);
}

// Sanitize a group sequence (off the wire or out of the cache): known keys
// only, deduped. An unknown key from a future build is dropped rather than
// carried, since nothing here can render it.
function cleanGroupOrder(value: unknown): CalendarGroupKey[] | null {
  if (!Array.isArray(value)) return null;
  const seen = new Set<string>();
  return value.filter((k): k is CalendarGroupKey => {
    if (typeof k !== 'string' || !CALENDAR_GROUP_KEYS.includes(k as CalendarGroupKey)) return false;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// Adopt the account's stored arrangement over this device's, and seed the
// account from the device for anything it has never stored. Field by field: an
// ABSENT field means the account has no opinion yet (so this device's choice
// becomes it — the upgrade path for a user whose colors predate this being
// server-backed), while a PRESENT-but-empty one is a real value the user
// arrived at ("nothing hidden", "no overrides") and must win over the cache.
function adoptCalendarPrefs(remote: unknown) {
  const r = (remote && typeof remote === 'object' && !Array.isArray(remote)
    ? remote
    : null) as CalendarPrefsPayload | null;
  const seed: CalendarPrefsPayload = {};
  let colorsChanged = false;
  let orderChanged = false;
  let groupOrderChanged = false;
  let visChanged = false;
  let deletedChanged = false;
  let alertsOffChanged = false;
  let archivedChanged = false;

  const rawColors = r?.colors;
  if (rawColors && typeof rawColors === 'object' && !Array.isArray(rawColors)) {
    const next: ColorMap = {};
    for (const [id, hex] of Object.entries(rawColors)) {
      if (typeof hex === 'string' && /^#[0-9a-fA-F]{6}$/.test(hex)) next[id] = hex;
    }
    if (JSON.stringify(next) !== JSON.stringify(colorOverrideState)) {
      colorOverrideState = next;
      AsyncStorage.setItem(COLORS_KEY, JSON.stringify(next)).catch(() => {});
      colorsChanged = true;
    }
  } else if (Object.keys(colorOverrideState).length) {
    seed.colors = { ...colorOverrideState };
  }

  const order = cleanIdList(r?.order);
  if (order) {
    if (JSON.stringify(order) !== JSON.stringify(orderState ?? [])) {
      orderState = order;
      AsyncStorage.setItem(ORDER_KEY, JSON.stringify(order)).catch(() => {});
      orderChanged = true;
    }
  } else if ((orderState ?? []).length) {
    seed.order = [...orderState!];
  }

  const groupOrder = cleanGroupOrder(r?.groupOrder);
  if (groupOrder) {
    if (JSON.stringify(groupOrder) !== JSON.stringify(groupOrderState ?? [])) {
      groupOrderState = groupOrder;
      AsyncStorage.setItem(GROUP_ORDER_KEY, JSON.stringify(groupOrder)).catch(() => {});
      groupOrderChanged = true;
    }
  } else if ((groupOrderState ?? []).length) {
    seed.groupOrder = [...groupOrderState!];
  }

  const hidden = cleanIdList(r?.hidden);
  const localHidden = Object.keys(visState ?? {}).filter((id) => visState![id] === false);
  if (hidden) {
    if (JSON.stringify([...hidden].sort()) !== JSON.stringify([...localHidden].sort())) {
      // Rebuild rather than patch: visible is the default for every id, so the
      // account's hidden list fully determines the map (an id it doesn't name
      // is visible, which is also how absent ids read — `visibility[id] !==
      // false` at every call site).
      const next = defaultVis();
      for (const id of hidden) next[id] = false;
      visState = next;
      AsyncStorage.setItem(VIS_KEY, JSON.stringify(next)).catch(() => {});
      visChanged = true;
    }
  } else if (localHidden.length) {
    seed.hidden = localHidden;
  }

  const deleted = cleanIdList(r?.deletedDefaults)?.filter((id) => DELETABLE_DEFAULT_IDS.includes(id));
  if (deleted) {
    if (JSON.stringify(deleted) !== JSON.stringify(deletedDefaultsState ?? [])) {
      deletedDefaultsState = deleted;
      AsyncStorage.setItem(DELETED_DEFAULTS_KEY, JSON.stringify(deleted)).catch(() => {});
      deletedChanged = true;
    }
  } else if ((deletedDefaultsState ?? []).length) {
    seed.deletedDefaults = [...deletedDefaultsState!];
  }

  const alertsOff = cleanIdList(r?.alertsOff);
  if (alertsOff) {
    if (JSON.stringify(alertsOff) !== JSON.stringify(defaultAlertsOffState ?? [])) {
      defaultAlertsOffState = alertsOff;
      AsyncStorage.setItem(DEFAULT_ALERTS_OFF_KEY, JSON.stringify(alertsOff)).catch(() => {});
      alertsOffChanged = true;
    }
  } else if ((defaultAlertsOffState ?? []).length) {
    seed.alertsOff = [...defaultAlertsOffState!];
  }

  const archived = cleanIdList(r?.archived);
  if (archived) {
    if (JSON.stringify(archived) !== JSON.stringify(archivedState ?? [])) {
      archivedState = archived;
      AsyncStorage.setItem(ARCHIVED_KEY, JSON.stringify(archived)).catch(() => {});
      archivedChanged = true;
    }
  } else if ((archivedState ?? []).length) {
    seed.archived = [...archivedState!];
  }

  if (Object.keys(seed).length) settingsApi.update({ calendarPrefs: seed }).catch(() => {});

  if (colorsChanged) {
    syncColorOverrides();
    colorSubs.forEach((fn) => fn());
  }
  if (orderChanged) orderSubs.forEach((fn) => fn());
  if (groupOrderChanged) groupOrderSubs.forEach((fn) => fn());
  if (visChanged) visSubs.forEach((fn) => fn());
  if (deletedChanged) deletedSubs.forEach((fn) => fn());
  if (alertsOffChanged) defaultAlertsSubs.forEach((fn) => fn());
  if (archivedChanged) archivedSubs.forEach((fn) => fn());
  // A muted-alerts change moves which events the on-device scheduler may
  // notify for, so the rolling reminder window has to be rebuilt.
  return alertsOffChanged;
}

// Adopt the account's stored alert configs (or seed the account from this
// device when it has none). Fire-and-forget from ensureLoaded: the cache has
// already painted, so this only corrects it.
//
// The seed direction matters for the upgrade path — a user who configured
// alerts BEFORE the settings were server-backed has them only on this device,
// and the server's `null` means "never configured", not "off". Uploading the
// device's non-default config in that case is what carries those settings
// forward instead of quietly dropping them on the next sign-out.
async function hydrateAccountPrefsFromServer(): Promise<void> {
  // An edit made WHILE the fetch is in flight is newer than anything it can
  // return, so it wins — adopting the response over it would put the user's
  // alerts back to what they just changed them from.
  const seq = alertPrefsEditSeq;
  const calSeq = calPrefsEditSeq;
  let data: { occasionAlerts?: unknown; holidayAlerts?: unknown; calendarPrefs?: unknown };
  try {
    ({ data } = await settingsApi.get());
  } catch {
    return; // offline / signed out — the cache stands; the next load retries.
  }
  // The arrangement is guarded on its own counter, so an alert edit in flight
  // doesn't hold back the colors (or the reverse).
  let changed = calPrefsEditSeq === calSeq && adoptCalendarPrefs(data?.calendarPrefs);
  if (alertPrefsEditSeq !== seq) {
    if (changed) rebuildReminderWindow();
    return;
  }
  const adopt = (
    server: unknown,
    local: AlertPrefsShape | null,
    defaults: AlertPrefsShape,
    apply: (next: AlertPrefsShape) => void,
    field: 'occasionAlerts' | 'holidayAlerts'
  ) => {
    const remote = normalizeAlertPrefs(server, defaults.time);
    if (remote) {
      if (!samePrefs(remote, local)) {
        apply(remote);
        changed = true;
      }
    } else if (local && !samePrefs(local, defaults)) {
      // Nothing stored for the account yet: this device's own choice becomes it.
      settingsApi.update({ [field]: local }).catch(() => {});
    }
  };
  adopt(data?.occasionAlerts, occasionAlertState, DEFAULT_OCCASION_ALERTS, (next) => {
    occasionAlertState = next;
    AsyncStorage.setItem(OCCASION_ALERTS_KEY, JSON.stringify(next)).catch(() => {});
    occasionAlertSubs.forEach((fn) => fn());
  }, 'occasionAlerts');
  adopt(data?.holidayAlerts, holidayAlertState, DEFAULT_HOLIDAY_ALERTS, (next) => {
    holidayAlertState = next;
    AsyncStorage.setItem(HOLIDAY_ALERTS_KEY, JSON.stringify(next)).catch(() => {});
    holidayAlertSubs.forEach((fn) => fn());
  }, 'holidayAlerts');
  // The prefs the reminder window was last built from just changed under it
  // (a fresh sign-in, or another device's edit), so rebuild it.
  if (changed) rebuildReminderWindow();
}

// Rebuild the rolling on-device reminder window. Lazy require: lib/notifications
// imports THIS module, and pulls in expo-notifications.
function rebuildReminderWindow() {
  try {
    const { rescheduleReminders } = require('./notifications') as typeof import('./notifications');
    rescheduleReminders().catch(() => {});
  } catch {}
}

// ── Holiday-calendar mutations (server-backed via customCalendarsApi) ─────────
// Optimistically patch a holiday calendar's config locally (snappy toggles),
// then persist best-effort; the next refresh reconciles on failure.
function patchHolidayConfigLocal(id: string, patch: Partial<{ selectedRegions: string[]; disabledIds: string[] }>) {
  let updated: CustomCalendar['holiday'];
  const next = (customState ?? []).map((c) => {
    if (c.id !== id || !c.holiday) return c;
    updated = { ...c.holiday, ...patch };
    return { ...c, holiday: updated };
  });
  if (!updated) return;
  commitCustom(next);
  customCalendarsApi.update(id, { holiday: updated }).catch(() => {});
}

async function serverAddHolidayCalendar(country: CountryCode): Promise<string> {
  const key = `custom-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const { data } = await customCalendarsApi.create({
    key,
    name: holidayCalendarName(country),
    color: HOLIDAY_CALENDAR_COLORS[country],
    alertsEnabled: true,
    sharedWithHousehold: false,
    householdAccess: 'full',
    sharedWith: [],
    sharedWithOutside: [],
    holiday: { country, selectedRegions: [], disabledIds: [] },
  });
  commitCustom([...(customState ?? []), fromRecord(data)]);
  return data.key;
}

// Auto-select the detected home province/state on holiday calendars of that
// country which have no regional picks yet. Never overrides an explicit choice
// (any non-empty selectedRegions is left alone). Called when the home address
// is saved and from the first-run seed.
export async function autoSelectHolidayRegion(country: CountryCode, region: string): Promise<void> {
  await ensureLoaded();
  for (const c of customState ?? []) {
    if (c.mine && c.holiday?.country === country && c.holiday.selectedRegions.length === 0) {
      patchHolidayConfigLocal(c.id, { selectedRegions: [region] });
    }
  }
}

async function serverRemoveHolidayCalendar(id: string): Promise<void> {
  await customCalendarsApi.remove(id);
  commitCustom((customState ?? []).filter((c) => c.id !== id));
  if (visState && id in visState) {
    const { [id]: _gone, ...rest } = visState;
    visState = rest;
    saveVis();
    visSubs.forEach((fn) => fn());
  }
}

// Calendars whose events must never display alerts (the Edit Calendar "Alerts"
// switch turned off) — custom calendars plus muted defaults. lib/notifications
// consults this before scheduling.
export async function getAlertMutedCalendarIds(): Promise<Set<string>> {
  await ensureLoaded();
  return new Set([
    ...(customState ?? []).filter((c) => !c.alertsEnabled).map((c) => c.id),
    ...(defaultAlertsOffState ?? []),
  ]);
}

// The Occasions calendar's alert config (calendar-level). lib/notifications
// reads this to schedule on-device occasion reminders.
export async function getOccasionAlertPrefs(): Promise<OccasionAlertPrefs> {
  await ensureLoaded();
  return occasionAlertState ?? { ...DEFAULT_OCCASION_ALERTS };
}

// The alert config shared by every holiday calendar. lib/notifications reads
// this to schedule on-device holiday reminders (off unless the user picks one).
export async function getHolidayAlertPrefs(): Promise<HolidayAlertPrefs> {
  await ensureLoaded();
  return holidayAlertState ?? { ...DEFAULT_HOLIDAY_ALERTS };
}

// Custom-calendar ids this user can access. Events referencing a custom id
// outside this set belong to a housemate's unshared calendar and must be
// hidden — the server can't filter them (calendarType is client-territory
// post-§9), so lib/calendarData enforces access with this set.
export async function getAccessibleCustomCalendarIds(): Promise<Set<string>> {
  await ensureLoaded();
  return new Set((customState ?? []).map((c) => c.id));
}

// Every custom calendar this user can see, for consumers outside React (the
// Wildroot today-file writer resolves the shared calendar's name from it).
export async function getCustomCalendars(): Promise<CustomCalendar[]> {
  await ensureLoaded();
  return [...(customState ?? [])];
}

// Subscribed (feed-backed) calendars this user can see — mine and shared alike.
// lib/calendarFeeds fetches and expands their ICS client-side; the server never
// holds the events (E2EE).
export async function getSubscribedCalendars(): Promise<CustomCalendar[]> {
  await ensureLoaded();
  return (customState ?? []).filter((c) => !!c.feedUrl);
}

// ── Calendar visibility hook ────────────────────────────────────────────────
export function useCalendarVisibility() {
  const [vis, setVis] = useState<VisMap>(visState ?? defaultVis());
  // This hook instance's subscriber, so mutations made HERE can commit their
  // own screen's update urgently while every other consumer follows in a
  // transition (see broadcast below).
  const subRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const sub = () => setVis({ ...(visState ?? defaultVis()) });
    subRef.current = sub;
    visSubs.add(sub);
    ensureLoaded().then(sub);
    return () => {
      subRef.current = null;
      visSubs.delete(sub);
    };
  }, []);

  // The toggle must FEEL instant: re-render the screen the user is touching
  // first (urgent), then let the other mounted consumers — notably the month
  // grid still mounted beneath the Calendars modal, whose re-render is heavy —
  // follow as an interruptible transition instead of blocking this commit.
  function broadcast() {
    subRef.current?.();
    startTransition(() => {
      visSubs.forEach((fn) => {
        if (fn !== subRef.current) fn();
      });
    });
  }

  function setVisible(id: string, visible: boolean) {
    visState = { ...(visState ?? defaultVis()), [id]: visible };
    saveVis();
    broadcast();
  }
  function setAll(visible: boolean) {
    visState = Object.fromEntries(CALENDARS.map((c) => [c.id, visible]));
    saveVis();
    broadcast();
  }

  return { visibility: vis, setVisible, setAll };
}

// ── Month-grid density hook ─────────────────────────────────────────────────
// The top-right view switcher's current mode, persisted device-local and shared
// live with every mounted consumer (same subscriber pattern as visibility).
export function useMonthDensity() {
  const [density, setDensityState] = useState<MonthDensity>(densityState ?? DEFAULT_DENSITY);

  useEffect(() => {
    const sub = () => setDensityState(densityState ?? DEFAULT_DENSITY);
    densitySubs.add(sub);
    ensureLoaded().then(sub);
    return () => {
      densitySubs.delete(sub);
    };
  }, []);

  function setDensity(next: MonthDensity) {
    densityState = next;
    AsyncStorage.setItem(DENSITY_KEY, next).catch(() => {});
    densitySubs.forEach((fn) => fn());
  }

  return { density, setDensity };
}

// ── Day-view mode hook ──────────────────────────────────────────────────────
// The day view's own switcher mode (Single Day / Multi Day / List), persisted
// device-local and shared live with every mounted consumer.
export function useDayViewMode() {
  const [mode, setModeState] = useState<DayViewMode>(dayViewState ?? DEFAULT_DAY_VIEW);

  useEffect(() => {
    const sub = () => setModeState(dayViewState ?? DEFAULT_DAY_VIEW);
    dayViewSubs.add(sub);
    ensureLoaded().then(sub);
    return () => {
      dayViewSubs.delete(sub);
    };
  }, []);

  function setMode(next: DayViewMode) {
    dayViewState = next;
    AsyncStorage.setItem(DAY_VIEW_KEY, next).catch(() => {});
    dayViewSubs.forEach((fn) => fn());
  }

  return { mode, setMode };
}

// Holiday calendars this user can see (own + shared), to read anywhere (grid,
// day, agenda, search, print). Derived from the server-backed custom-calendar
// list; each device computes the dates via getHolidays.
export async function getHolidayCalendars(): Promise<HolidayCalendar[]> {
  await ensureLoaded();
  return deriveHolidayCals();
}

// Non-hook reads of the effective color map and visibility toggles, for
// consumers outside React (the widget snapshot writer). Same values the
// useCalendarColors()/useCalendarVisibility() hooks expose, minus reactivity —
// callers run per-pass (after a data change), so they re-read every time.
export async function getCalendarColorMap(): Promise<ColorMap> {
  await ensureLoaded();
  return mergedColors();
}

export async function getCalendarVisibility(): Promise<VisMap> {
  await ensureLoaded();
  return { ...(visState ?? defaultVis()) };
}

// ── Holiday calendars hook ──────────────────────────────────────────────────
export function useHolidayCalendars() {
  const [calendars, setCalendars] = useState<HolidayCalendar[]>(deriveHolidayCals());

  useEffect(() => {
    // Holiday calendars live in customState now, so track the custom subs.
    const sub = () => setCalendars(deriveHolidayCals());
    customSubs.add(sub);
    ensureLoaded().then(sub);
    return () => {
      customSubs.delete(sub);
    };
  }, []);

  // Add a country's holiday calendar (no-op if already added). Returns its id.
  // Server-first (throws offline) like other custom-calendar mutations.
  async function addCountry(country: CountryCode): Promise<string> {
    const existing = deriveHolidayCals().find((c) => c.country === country);
    if (existing) return existing.id;
    return serverAddHolidayCalendar(country);
  }
  async function removeCalendar(id: string) {
    await serverRemoveHolidayCalendar(id);
  }
  function setDisabled(id: string, holidayIds: string[], disabled: boolean) {
    const cal = deriveHolidayCals().find((c) => c.id === id);
    if (!cal) return;
    const set = new Set(cal.disabledIds);
    for (const hid of holidayIds) {
      if (disabled) set.add(hid);
      else set.delete(hid);
    }
    patchHolidayConfigLocal(id, { disabledIds: [...set] });
  }
  // Toggle one holiday within a calendar (enabled ⇄ disabled). For cultural /
  // religious holidays only — national is always on, regional is region-driven.
  function toggle(id: string, holidayId: string) {
    const cal = deriveHolidayCals().find((c) => c.id === id);
    if (!cal) return;
    setDisabled(id, [holidayId], !cal.disabledIds.includes(holidayId));
  }
  // Enable/disable a group of holidays within a calendar at once.
  function setGroup(id: string, holidayIds: string[], on: boolean) {
    setDisabled(id, holidayIds, !on);
  }
  const isEnabled = (id: string, holidayId: string) =>
    !(deriveHolidayCals().find((c) => c.id === id)?.disabledIds.includes(holidayId));

  // Include/exclude a whole province/state's holidays by region name.
  function setRegions(id: string, regionNames: string[], on: boolean) {
    const cal = deriveHolidayCals().find((c) => c.id === id);
    if (!cal) return;
    const set = new Set(cal.selectedRegions);
    for (const name of regionNames) {
      if (on) set.add(name);
      else set.delete(name);
    }
    patchHolidayConfigLocal(id, { selectedRegions: [...set] });
  }
  function toggleRegion(id: string, regionName: string) {
    const cal = deriveHolidayCals().find((c) => c.id === id);
    if (!cal) return;
    setRegions(id, [regionName], !cal.selectedRegions.includes(regionName));
  }
  const isRegionSelected = (id: string, regionName: string) =>
    !!deriveHolidayCals().find((c) => c.id === id)?.selectedRegions.includes(regionName);

  return {
    calendars,
    addCountry,
    removeCalendar,
    toggle,
    setGroup,
    isEnabled,
    setRegions,
    toggleRegion,
    isRegionSelected,
  };
}

// Whether the calendar arrangement is ready to PAINT (see markPrefsReady). The
// RootNavigator holds its splash on this while signed in, so the calendar's
// first frame already carries the user's colors instead of the app defaults.
//
// `enabled` is the signed-in gate, and it is what re-arms the load: sign-out
// wipes the prefs (resetCalendarPrefs), and this hook lives in an
// always-mounted gate, so a hook that subscribed once and never re-ran would
// report "not ready" forever after an account switch and hold the splash for
// good (the deadlock lib/unlock and lib/viewerAccess both document). Flipping
// `enabled` false→true re-runs the effect, which restarts ensureLoaded.
export function useCalendarPrefsReady(enabled: boolean): boolean {
  const [ready, setReady] = useState(prefsReady);

  useEffect(() => {
    if (!enabled) return;
    const sub = () => setReady(prefsReady);
    readySubs.add(sub);
    sub();
    void ensureLoaded().then(sub);
    return () => {
      readySubs.delete(sub);
    };
  }, [enabled]);

  return !enabled || ready;
}

// ── Calendar color hook ────────────────────────────────────────────────────
export function useCalendarColors() {
  const [colors, setColors] = useState<ColorMap>(mergedColors());

  useEffect(() => {
    const sub = () => setColors(mergedColors());
    colorSubs.add(sub);
    ensureLoaded().then(sub);
    return () => {
      colorSubs.delete(sub);
    };
  }, []);

  // The cache write is the fast read for the next launch; the account write is
  // what survives a sign-out (see hydrateAccountPrefsFromServer).
  function persist() {
    AsyncStorage.setItem(COLORS_KEY, JSON.stringify(colorOverrideState)).catch(() => {});
    pushCalendarPrefs();
    syncColorOverrides();
    colorSubs.forEach((fn) => fn());
  }
  function setColor(id: string, color: string) {
    colorOverrideState = { ...colorOverrideState, [id]: color };
    persist();
  }
  function resetColor(id: string) {
    const next = { ...colorOverrideState };
    delete next[id];
    colorOverrideState = next;
    persist();
  }

  return { colors, setColor, resetColor };
}

// ── Calendar order hook ─────────────────────────────────────────────────────
// Stable-sort a list of calendar-like items by the user's saved order: ids the
// user has arranged come first in that sequence, and anything not yet ordered
// (e.g. a newly added calendar) keeps its incoming order after them.
export function sortByCalendarOrder<T extends { id: string }>(items: T[], order: string[]): T[] {
  const rank = new Map(order.map((id, i) => [id, i]));
  const at = (id: string) => (rank.has(id) ? rank.get(id)! : order.length);
  return items
    .map((item, i) => ({ item, i }))
    .sort((a, b) => at(a.item.id) - at(b.item.id) || a.i - b.i)
    .map((x) => x.item);
}

export function useCalendarOrder() {
  const [order, setOrderState] = useState<string[]>(orderState ?? []);

  useEffect(() => {
    const sub = () => setOrderState([...(orderState ?? [])]);
    orderSubs.add(sub);
    ensureLoaded().then(sub);
    return () => {
      orderSubs.delete(sub);
    };
  }, []);

  // Persist the full ordered id list the caller computed (from the currently
  // displayed calendars), then broadcast so every list re-sorts live.
  function setOrder(ids: string[]) {
    orderState = ids;
    AsyncStorage.setItem(ORDER_KEY, JSON.stringify(ids)).catch(() => {});
    pushCalendarPrefs();
    orderSubs.forEach((fn) => fn());
  }

  return { order, setOrder };
}

// ── Calendar GROUP order hook ───────────────────────────────────────────────
// The sequence the audience sections (HOUSEHOLD / JUST ME / SHARED) list in.
// Same sparse contract as the per-calendar order: a key the user never moved
// trails the ones they did, in CALENDAR_GROUP_KEYS order.
export function sortByGroupOrder<T extends { key: CalendarGroupKey }>(
  groups: T[],
  order: CalendarGroupKey[]
): T[] {
  const rank = new Map(order.map((key, i) => [key, i]));
  const at = (key: CalendarGroupKey) => (rank.has(key) ? rank.get(key)! : order.length);
  return groups
    .map((group, i) => ({ group, i }))
    .sort((a, b) => at(a.group.key) - at(b.group.key) || a.i - b.i)
    .map((x) => x.group);
}

export function useCalendarGroupOrder() {
  const [groupOrder, setState] = useState<CalendarGroupKey[]>(groupOrderState ?? []);

  useEffect(() => {
    const sub = () => setState([...(groupOrderState ?? [])]);
    groupOrderSubs.add(sub);
    ensureLoaded().then(sub);
    return () => {
      groupOrderSubs.delete(sub);
    };
  }, []);

  // Persist the full group sequence, then broadcast so both calendar lists
  // re-section live.
  function setGroupOrder(keys: CalendarGroupKey[]) {
    groupOrderState = keys;
    AsyncStorage.setItem(GROUP_ORDER_KEY, JSON.stringify(keys)).catch(() => {});
    pushCalendarPrefs();
    groupOrderSubs.forEach((fn) => fn());
  }

  return { groupOrder, setGroupOrder };
}

// ── Custom calendars hook ───────────────────────────────────────────────────
export function useCustomCalendars() {
  const [calendars, setCalendars] = useState<CustomCalendar[]>(customState ?? []);
  // `loaded` = the SERVER list has landed this session, so an empty `calendars`
  // is a real "none" and not "still fetching". Surfaces that render a
  // definitive empty verdict must gate on it; ones that just list what they
  // have can ignore it.
  const [loaded, setLoaded] = useState<boolean>(customServerLoaded);

  useEffect(() => {
    const sub = () => {
      setCalendars([...(customState ?? [])]);
      setLoaded(customServerLoaded);
    };
    customSubs.add(sub);
    ensureLoaded().then(sub);
    return () => {
      customSubs.delete(sub);
    };
  }, []);

  // Mutations are server-first (they throw offline — callers surface the
  // error); local state and the cache follow only after the server accepts.
  async function addCalendar(cal: Omit<CustomCalendar, 'id' | 'ownerId' | 'mine' | 'access'>): Promise<CustomCalendar> {
    const key = `custom-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    const { data } = await customCalendarsApi.create({ key, ...cal });
    const created = fromRecord(data);
    commitCustom([...(customState ?? []), created]);
    return created;
  }
  async function updateCalendar(id: string, patch: Partial<Omit<CustomCalendar, 'id' | 'ownerId' | 'mine' | 'access'>>) {
    const { data } = await customCalendarsApi.update(id, patch);
    commitCustom((customState ?? []).map((c) => (c.id === id ? fromRecord(data) : c)));
  }
  async function removeCalendar(id: string) {
    await customCalendarsApi.remove(id);
    commitCustom((customState ?? []).filter((c) => c.id !== id));
    // Drop its visibility entry so a future calendar can't inherit stale state.
    if (visState && id in visState) {
      const { [id]: _gone, ...rest } = visState;
      visState = rest;
      saveVis();
      visSubs.forEach((fn) => fn());
    }
  }

  return { calendars, loaded, addCalendar, updateCalendar, removeCalendar };
}

// ── Deleted default calendars hook ──────────────────────────────────────────
// The built-in household calendars can be deleted from the Calendars view:
// the row disappears and the calendar's events hide (via the visibility map).
// Add Calendar offers "Add back <name> Calendar" to restore. Device-local,
// like the rest of the calendar prefs.
export function useDeletedDefaultCalendars() {
  const [deletedIds, setDeletedIds] = useState<string[]>(deletedDefaultsState ?? []);

  useEffect(() => {
    const sub = () => setDeletedIds([...(deletedDefaultsState ?? [])]);
    deletedSubs.add(sub);
    ensureLoaded().then(sub);
    return () => {
      deletedSubs.delete(sub);
    };
  }, []);

  function persist(next: string[]) {
    deletedDefaultsState = next;
    AsyncStorage.setItem(DELETED_DEFAULTS_KEY, JSON.stringify(next)).catch(() => {});
    pushCalendarPrefs();
    deletedSubs.forEach((fn) => fn());
  }
  function setEventsVisible(id: string, visible: boolean) {
    visState = { ...(visState ?? defaultVis()), [id]: visible };
    saveVis();
    visSubs.forEach((fn) => fn());
  }
  function deleteDefault(id: string) {
    if (!DELETABLE_DEFAULT_IDS.includes(id)) return;
    if (!(deletedDefaultsState ?? []).includes(id)) persist([...(deletedDefaultsState ?? []), id]);
    setEventsVisible(id, false);
  }
  function restoreDefault(id: string) {
    persist((deletedDefaultsState ?? []).filter((x) => x !== id));
    setEventsVisible(id, true);
  }

  return { deletedIds, deleteDefault, restoreDefault };
}

// ── Default calendar alerts hook ────────────────────────────────────────────
// The built-in calendars' "Event Alerts" switch (Edit Calendar): muted ids are
// merged into getAlertMutedCalendarIds so the reminder scheduler skips them.
export function useDefaultCalendarAlerts() {
  const [mutedIds, setMutedIds] = useState<string[]>(defaultAlertsOffState ?? []);

  useEffect(() => {
    const sub = () => setMutedIds([...(defaultAlertsOffState ?? [])]);
    defaultAlertsSubs.add(sub);
    ensureLoaded().then(sub);
    return () => {
      defaultAlertsSubs.delete(sub);
    };
  }, []);

  function setAlertsEnabled(id: string, enabled: boolean) {
    const set = new Set(defaultAlertsOffState ?? []);
    if (enabled) set.delete(id);
    else set.add(id);
    defaultAlertsOffState = [...set];
    AsyncStorage.setItem(DEFAULT_ALERTS_OFF_KEY, JSON.stringify(defaultAlertsOffState)).catch(() => {});
    pushCalendarPrefs();
    defaultAlertsSubs.forEach((fn) => fn());
  }

  return { mutedIds, setAlertsEnabled };
}

// ── Archived calendars hook ─────────────────────────────────────────────────
// The Archive is where a long calendar list puts the calendars the user rarely
// needs (Google Calendar's "hide from list", Outlook's collapsed groups):
// archiving files the calendar under the collapsed ARCHIVED section of the
// Calendars view AND turns it off on the calendar, so it is out of the way by
// default. It is not a delete — events, sharing and alerts stay as they are,
// and the user can still flip an archived calendar on to peek at it.
// Unarchiving returns it to its audience section and turns it back on (the
// user is bringing it back because they want it). One push carries both the
// archive list and the visibility change, so the account never holds half.
export function setCalendarArchived(id: string, archived: boolean) {
  const set = new Set(archivedState ?? []);
  if (archived) set.add(id);
  else set.delete(id);
  archivedState = [...set];
  visState = { ...(visState ?? defaultVis()), [id]: !archived };
  AsyncStorage.setItem(ARCHIVED_KEY, JSON.stringify(archivedState)).catch(() => {});
  AsyncStorage.setItem(VIS_KEY, JSON.stringify(visState)).catch(() => {});
  pushCalendarPrefs();
  archivedSubs.forEach((fn) => fn());
  visSubs.forEach((fn) => fn());
}

export function useArchivedCalendars() {
  const [archivedIds, setIds] = useState<string[]>(archivedState ?? []);

  useEffect(() => {
    const sub = () => setIds([...(archivedState ?? [])]);
    archivedSubs.add(sub);
    ensureLoaded().then(sub);
    return () => {
      archivedSubs.delete(sub);
    };
  }, []);

  return { archivedIds, setArchived: setCalendarArchived };
}

// ── Occasions calendar-level alert prefs ────────────────────────────────────
// Write the Occasions alert config to all three places it lives: the device
// cache (instant reads), the account (survives sign-out — see
// hydrateAccountPrefsFromServer), and every mounted subscriber.
export function setOccasionAlertPrefs(next: OccasionAlertPrefs) {
  // Normalise: unique, sorted offsets; keep a valid HH:mm time.
  const offsets = [...new Set(next.offsets.filter((n) => Number.isFinite(n) && n >= 0))].sort((a, b) => a - b);
  const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(next.time) ? next.time : DEFAULT_OCCASION_ALERTS.time;
  occasionAlertState = { offsets, time };
  alertPrefsEditSeq++;
  AsyncStorage.setItem(OCCASION_ALERTS_KEY, JSON.stringify(occasionAlertState)).catch(() => {});
  settingsApi.update({ occasionAlerts: occasionAlertState }).catch(() => {});
  occasionAlertSubs.forEach((fn) => fn());
}

export function useOccasionAlertPrefs() {
  const [prefs, setPrefs] = useState<OccasionAlertPrefs>(occasionAlertState ?? { ...DEFAULT_OCCASION_ALERTS });

  useEffect(() => {
    const sub = () => setPrefs({ ...(occasionAlertState ?? { ...DEFAULT_OCCASION_ALERTS }) });
    occasionAlertSubs.add(sub);
    ensureLoaded().then(sub);
    return () => {
      occasionAlertSubs.delete(sub);
    };
  }, []);

  return { prefs, setOccasionAlertPrefs };
}

// ── Holiday calendars' shared alert prefs ───────────────────────────────────
// One config for every holiday calendar, so the Holiday Alerts screen reached
// from any country's holidays editor edits the same settings. Written to the
// device cache, the account, and every mounted subscriber (see above).
export function setHolidayAlertPrefs(next: HolidayAlertPrefs) {
  // Normalise: unique, sorted offsets; keep a valid HH:mm time.
  const offsets = [...new Set(next.offsets.filter((n) => Number.isFinite(n) && n >= 0))].sort((a, b) => a - b);
  const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(next.time) ? next.time : DEFAULT_HOLIDAY_ALERTS.time;
  holidayAlertState = { offsets, time };
  alertPrefsEditSeq++;
  AsyncStorage.setItem(HOLIDAY_ALERTS_KEY, JSON.stringify(holidayAlertState)).catch(() => {});
  settingsApi.update({ holidayAlerts: holidayAlertState }).catch(() => {});
  holidayAlertSubs.forEach((fn) => fn());
}

export function useHolidayAlertPrefs() {
  const [prefs, setPrefs] = useState<HolidayAlertPrefs>(holidayAlertState ?? { ...DEFAULT_HOLIDAY_ALERTS });

  useEffect(() => {
    const sub = () => setPrefs({ ...(holidayAlertState ?? { ...DEFAULT_HOLIDAY_ALERTS }) });
    holidayAlertSubs.add(sub);
    ensureLoaded().then(sub);
    return () => {
      holidayAlertSubs.delete(sub);
    };
  }, []);

  return { prefs, setHolidayAlertPrefs };
}
