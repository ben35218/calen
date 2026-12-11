import React from 'react';
import { render, fireEvent, cleanup } from '@testing-library/react-native';

// The Calendars manager's interaction contract (calendar.md → Calendars view):
// tapping a row toggles visibility (rows are single-purpose), navigation lives
// in the trailing Open pill / edit button, and locked add-on calendars collapse
// into one storefront row instead of rendering in HOUSEHOLD.

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
);

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
  // SwipeableRow (the Archive swipe) reads it to pause the back gesture.
  NavigationContext: require('react').createContext(undefined),
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null, MaterialCommunityIcons: () => null }));
// The row swipe lives in components/ui, which pulls in native modules.
jest.mock('react-native-keyboard-controller', () => ({
  KeyboardAwareScrollView: ({ children }: { children: React.ReactNode }) => children,
  KeyboardController: { isVisible: () => false, state: () => null },
}));
jest.mock('@react-native-community/datetimepicker', () => () => null);
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }),
}));
jest.mock('react-native-reanimated', () => {
  const { View, ScrollView } = require('react-native');
  return {
    __esModule: true,
    default: { View, ScrollView },
    useSharedValue: (v: unknown) => ({ value: v }),
    useAnimatedRef: () => ({ current: { scrollTo: () => {} } }),
    useAnimatedScrollHandler: () => () => {},
    useAnimatedStyle: () => ({}),
    interpolate: () => 0,
    Extrapolation: { CLAMP: 'clamp' },
    withRepeat: (v: unknown) => v,
    withTiming: (v: unknown) => v,
    withSequence: (v: unknown) => v,
  };
});

// The household member-count query (drives solo-household group merging).
// useQuery is mocked so the real householdApi is never called.
const mockHousehold = { memberCount: 2 as number | undefined };
jest.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: mockHousehold.memberCount }),
}));

const mockSetVisible = jest.fn();
const mockSetArchived = jest.fn();
const mockArchived = { ids: [] as string[] };
// Parameterized custom-calendar list per test.
const mockCustom = { list: [] as unknown[] };
// What the user arranged in Colors & Order (empty = the app's natural order).
const mockOrder = { ids: [] as string[] };
const mockGroupOrder = { keys: [] as string[] };
jest.mock('../../../lib/calendarPrefs', () => {
  const actual = jest.requireActual('../../../lib/calendarPrefs');
  return {
    CALENDARS: actual.CALENDARS,
    CALENDAR_GROUP_KEYS: actual.CALENDAR_GROUP_KEYS,
    calendarGroupOf: actual.calendarGroupOf,
    sortByCalendarOrder: actual.sortByCalendarOrder,
    sortByGroupOrder: actual.sortByGroupOrder,
    useCalendarVisibility: () => ({ visibility: { chores: false }, setVisible: mockSetVisible }),
    useCalendarColors: () => ({ colors: {} }),
    useCustomCalendars: () => ({ calendars: mockCustom.list }),
    useDeletedDefaultCalendars: () => ({ deletedIds: [] }),
    useArchivedCalendars: () => ({ archivedIds: mockArchived.ids, setArchived: mockSetArchived }),
    setCalendarArchived: (...a: unknown[]) => mockSetArchived(...a),
    useCalendarOrder: () => ({ order: mockOrder.ids, setOrder: jest.fn() }),
    useCalendarGroupOrder: () => ({ groupOrder: mockGroupOrder.keys, setGroupOrder: jest.fn() }),
    refreshCustomCalendars: jest.fn().mockResolvedValue(undefined),
  };
});

// A custom calendar with sensible defaults; override per test.
function customCal(overrides: Record<string, unknown>) {
  return {
    id: 'custom-x',
    name: 'Custom',
    color: '#123456',
    alertsEnabled: true,
    sharedWithHousehold: false,
    householdAccess: 'full',
    sharedWith: [],
    sharedWithOutside: [],
    mine: true,
    access: 'full',
    ...overrides,
  };
}

// Parameterized add-on ownership per test.
const mockOwned = { ids: new Set<string>(['recipes', 'maintenance', 'trips', 'birthdays', 'chores']) };
jest.mock('../../../lib/addons', () => {
  const actual = jest.requireActual('../../../lib/addons');
  return {
    ADDON_CALENDAR_IDS: actual.ADDON_CALENDAR_IDS,
    isAddonCalendar: actual.isAddonCalendar,
    isFreeAddon: actual.isFreeAddon,
    useOwnedAddons: () => ({
      owned: mockOwned.ids,
      loaded: true,
      isUnlocked: (id: string) => !actual.isAddonCalendar(id) || mockOwned.ids.has(id),
    }),
  };
});
jest.mock('../../../hooks/useBilling', () => ({
  useBilling: () => ({
    data: {
      addonCatalog: {
        items: [
          { key: 'recipes', label: 'Meals', price: 2.99, description: '' },
          { key: 'maintenance', label: 'Maintenance', price: 2.99, description: '' },
          { key: 'trips', label: 'Trips', price: 2.99, description: '' },
          { key: 'birthdays', label: 'Birthdays', price: 0, description: '' },
          { key: 'chores', label: 'Chores', price: 0, description: '' },
        ],
        bundle: { label: 'All add-ons', price: 7.99, description: '' },
      },
    },
  }),
}));

// Which calendars show in Wildroot (lib/wildroot) — parameterized per test.
const mockWildroot = { ids: [] as string[] };
jest.mock('../../../lib/wildroot', () => ({
  useWildrootShare: () => ({ isShared: (id: string) => mockWildroot.ids.includes(id) }),
}));

import CalendarsScreen from '../CalendarsScreen';

describe('CalendarsScreen rows', () => {
  beforeEach(() => {
    mockNavigate.mockClear();
    mockSetVisible.mockClear();
    mockOwned.ids = new Set(['recipes', 'maintenance', 'trips', 'birthdays', 'chores']);
    mockCustom.list = [];
  });
  afterEach(cleanup);

  it('tapping a row toggles visibility and never navigates', async () => {
    const view = await render(<CalendarsScreen />);
    await fireEvent.press(view.getByLabelText('Activities calendar'));
    expect(mockSetVisible).toHaveBeenCalledWith('activities', false); // visible → hide
    await fireEvent.press(view.getByLabelText('Chores calendar'));
    expect(mockSetVisible).toHaveBeenCalledWith('chores', true); // hidden → show
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('the Open pill navigates to the feature home; the edit button opens Edit Calendar', async () => {
    const view = await render(<CalendarsScreen />);
    await fireEvent.press(view.getByLabelText('Open Meals'));
    expect(mockNavigate).toHaveBeenCalledWith('KitchenHome');
    await fireEvent.press(view.getByLabelText('Edit Activities calendar'));
    expect(mockNavigate).toHaveBeenCalledWith('AddCalendar', { calendarId: 'activities' });
    expect(mockSetVisible).not.toHaveBeenCalled();
  });

  it('feature calendars carry BOTH the Open pill and the edit button', async () => {
    const view = await render(<CalendarsScreen />);
    expect(view.getByLabelText('Open Meals')).toBeTruthy();
    await fireEvent.press(view.getByLabelText('Edit Meals calendar'));
    expect(mockNavigate).toHaveBeenCalledWith('AddCalendar', { calendarId: 'recipes' });
  });

  it('holiday calendars: Open pill opens the holidays editor; the edit button opens Edit Calendar', async () => {
    mockCustom.list = [
      customCal({ id: 'custom-hol', name: 'Canadian Holidays', holiday: { country: 'CA', selectedRegions: [], disabledIds: [] } }),
    ];
    const view = await render(<CalendarsScreen />);
    await fireEvent.press(view.getByLabelText('Open Canadian Holidays'));
    expect(mockNavigate).toHaveBeenCalledWith('Holidays', { calendarId: 'custom-hol' });
    await fireEvent.press(view.getByLabelText('Edit Canadian Holidays calendar'));
    expect(mockNavigate).toHaveBeenCalledWith('AddCalendar', { calendarId: 'custom-hol' });
  });
});

describe('CalendarsScreen grouping', () => {
  beforeEach(() => {
    mockOwned.ids = new Set(['recipes', 'maintenance', 'trips', 'birthdays', 'chores']);
    mockCustom.list = [];
    mockHousehold.memberCount = 2;
    mockOrder.ids = [];
    mockGroupOrder.keys = [];
  });
  afterEach(cleanup);

  // Regression (2026-08-23): built-ins and customs rendered as two blocks, so a
  // custom calendar could never appear anywhere but below every built-in — the
  // position the user set in Colors & Order was ignored.
  it('a custom calendar renders where the user put it, interleaved with the built-ins', async () => {
    mockCustom.list = [customCal({ id: 'custom-hh', name: 'Family Events', sharedWithHousehold: true })];
    mockOrder.ids = ['activities', 'custom-hh', 'appointments'];
    const view = await render(<CalendarsScreen />);
    const names = view
      .getAllByText(/^(Activities|Family Events|Appointments)$/)
      .map((n) => n.props.children);
    expect(names).toEqual(['Activities', 'Family Events', 'Appointments']);
  });

  it('orders groups HOUSEHOLD → JUST ME → SHARED', async () => {
    mockCustom.list = [
      customCal({ id: 'custom-mine', name: 'Workouts' }), // just me
      customCal({ id: 'custom-out', name: 'Soccer', sharedWith: [{ userId: 'u1', access: 'full' }] }), // shared
    ];
    const view = await render(<CalendarsScreen />);
    const labels = view
      .getAllByText(/^(HOUSEHOLD|JUST ME|SHARED)$/)
      .map((n) => n.props.children);
    expect(labels).toEqual(['HOUSEHOLD', 'JUST ME', 'SHARED']);
  });

  it('honours the section sequence the user set in Colors & Order', async () => {
    mockGroupOrder.keys = ['shared', 'justMe'];
    mockCustom.list = [
      customCal({ id: 'custom-mine', name: 'Workouts' }), // just me
      customCal({ id: 'custom-out', name: 'Soccer', sharedWith: [{ userId: 'u1', access: 'full' }] }), // shared
    ];
    const view = await render(<CalendarsScreen />);
    const labels = view
      .getAllByText(/^(HOUSEHOLD|JUST ME|SHARED)$/)
      .map((n) => n.props.children);
    // Unlisted keys trail the arranged ones, so HOUSEHOLD drops to last.
    expect(labels).toEqual(['SHARED', 'JUST ME', 'HOUSEHOLD']);
  });

  it('every SHARED row states its direction: shared by you (with count) vs shared with you', async () => {
    mockCustom.list = [
      customCal({
        id: 'custom-out',
        name: 'Soccer',
        sharedWith: [{ userId: 'u1', access: 'full' }],
        sharedWithOutside: [{ email: 'a@b.c', access: 'view' }],
      }),
      customCal({ id: 'custom-in', name: 'Carpool', mine: false }),
    ];
    const view = await render(<CalendarsScreen />);
    expect(view.getByText('Shared by you · 2 contacts')).toBeTruthy();
    expect(view.getByText('Shared with you')).toBeTruthy();
  });

  it('calendars shown in Wildroot say so on their row', async () => {
    mockCustom.list = [
      customCal({ id: 'custom-kids', name: 'Kids', sharedWithHousehold: true }),
      customCal({ id: 'custom-out', name: 'Soccer', sharedWith: [{ userId: 'u1', access: 'full' }] }),
    ];
    mockWildroot.ids = ['activities', 'custom-kids', 'custom-out'];
    const view = await render(<CalendarsScreen />);
    // Built-in and household-wide rows: just the note; a shared row appends it.
    expect(view.getAllByText('Wildroot')).toHaveLength(2);
    expect(view.getByText('Shared by you · 1 contact · Wildroot')).toBeTruthy();
    mockWildroot.ids = [];
  });

  it('household-wide custom calendars carry no direction subtitle (the group says it)', async () => {
    mockCustom.list = [
      customCal({ id: 'custom-hh', name: 'Family Events', sharedWithHousehold: true }),
    ];
    const view = await render(<CalendarsScreen />);
    expect(view.getByText('Family Events')).toBeTruthy();
    expect(view.queryByText(/Shared by you/)).toBeNull();
  });

  it('solo household: unshared calendars merge into HOUSEHOLD and JUST ME disappears', async () => {
    mockHousehold.memberCount = 1;
    mockCustom.list = [
      customCal({ id: 'custom-hol', name: 'Canadian Holidays', holiday: { country: 'CA', selectedRegions: [], disabledIds: [] } }),
    ];
    const view = await render(<CalendarsScreen />);
    expect(view.queryByText('JUST ME')).toBeNull();
    expect(view.getByText('Canadian Holidays')).toBeTruthy();
    // Everything renders under the one HOUSEHOLD group.
    expect(view.getByText('HOUSEHOLD')).toBeTruthy();
  });

  it('with a second member, unshared calendars return to a meaningful JUST ME group', async () => {
    mockHousehold.memberCount = 2;
    mockCustom.list = [
      customCal({ id: 'custom-hol', name: 'Canadian Holidays', holiday: { country: 'CA', selectedRegions: [], disabledIds: [] } }),
    ];
    const view = await render(<CalendarsScreen />);
    expect(view.getByText('JUST ME')).toBeTruthy();
    expect(view.getByText('Canadian Holidays')).toBeTruthy();
  });
});

describe('CalendarsScreen add-ons storefront', () => {
  beforeEach(() => {
    mockNavigate.mockClear();
    mockOwned.ids = new Set();
  });
  afterEach(cleanup);

  it('locked add-on calendars (paid and unclaimed-free alike) collapse into one storefront row', async () => {
    const view = await render(<CalendarsScreen />);
    // No per-calendar rows for locked add-ons…
    expect(view.queryByLabelText('Meals calendar')).toBeNull();
    expect(view.queryByLabelText('Open Trips')).toBeNull();
    expect(view.queryByLabelText('Occasions calendar')).toBeNull();
    expect(view.queryByLabelText('Chores calendar')).toBeNull();
    // …just the single storefront row naming the full add-on catalog, in store
    // order, with no price — the store screen does the selling.
    expect(view.getByText('Meals, Maintenance, Trips, Occasions & Chores')).toBeTruthy();
    await fireEvent.press(view.getByLabelText('Add-ons'));
    expect(mockNavigate).toHaveBeenCalledWith('AddOns');
  });

  it('unclaimed free add-ons still fold into the one storefront row (no standalone rows)', async () => {
    mockOwned.ids = new Set(['recipes', 'maintenance', 'trips']);
    const view = await render(<CalendarsScreen />);
    // The still-locked free add-ons don't render as their own calendar rows…
    expect(view.queryByLabelText('Occasions calendar')).toBeNull();
    expect(view.queryByLabelText('Open Occasions')).toBeNull();
    expect(view.queryByLabelText('Chores calendar')).toBeNull();
    // …they collapse into the storefront row, which always names the full
    // catalog in store order with no price (owned or not).
    expect(view.getByLabelText('Add-ons')).toBeTruthy();
    expect(view.getByText('Meals, Maintenance, Trips, Occasions & Chores')).toBeTruthy();
  });

  it('all add-ons owned: rows render normally and the storefront row persists as the manage entry', async () => {
    mockOwned.ids = new Set(['recipes', 'maintenance', 'trips', 'birthdays', 'chores']);
    const view = await render(<CalendarsScreen />);
    expect(view.getByLabelText('Open Meals')).toBeTruthy();
    expect(view.getByLabelText('Open Occasions')).toBeTruthy();
    // The row is permanent — the entry point keeps its learned location and
    // future add-ons surface here — but its subtitle flips to a status line
    // instead of re-selling the owned catalog.
    expect(view.getByText('All add-ons added')).toBeTruthy();
    expect(view.queryByText('Meals, Maintenance, Trips, Occasions & Chores')).toBeNull();
    await fireEvent.press(view.getByLabelText('Add-ons'));
    expect(mockNavigate).toHaveBeenCalledWith('AddOns');
  });
});

describe('CalendarsScreen archive', () => {
  beforeEach(() => {
    mockSetArchived.mockClear();
    mockOwned.ids = new Set(['recipes', 'maintenance', 'trips', 'birthdays', 'chores']);
    mockCustom.list = [customCal({ id: 'custom-old', name: 'Old Team', sharedWithHousehold: true })];
    mockArchived.ids = [];
    mockOrder.ids = [];
    mockGroupOrder.keys = [];
  });
  afterEach(cleanup);

  it('every row offers a swipe Archive action that archives it (no confirm)', async () => {
    const view = await render(<CalendarsScreen />);
    await fireEvent.press(view.getByLabelText('Archive Old Team'));
    expect(mockSetArchived).toHaveBeenCalledWith('custom-old', true);
    expect(view.getByLabelText('Archive Activities')).toBeTruthy();
    // No ARCHIVED section while nothing is archived.
    expect(view.queryByLabelText(/Archived calendars/)).toBeNull();
  });

  it('archived calendars leave their section for a collapsed ARCHIVED section', async () => {
    mockArchived.ids = ['custom-old', 'activities'];
    const view = await render(<CalendarsScreen />);
    // Collapsed: neither row renders until the header is tapped.
    expect(view.queryByLabelText('Old Team calendar')).toBeNull();
    expect(view.queryByLabelText('Activities calendar')).toBeNull();
    expect(view.getByText('ARCHIVED · 2')).toBeTruthy();
    await fireEvent.press(view.getByLabelText('Archived calendars, 2'));
    expect(view.getByLabelText('Old Team calendar')).toBeTruthy();
    await fireEvent.press(view.getByLabelText('Unarchive Old Team'));
    expect(mockSetArchived).toHaveBeenCalledWith('custom-old', false);
  });
});
