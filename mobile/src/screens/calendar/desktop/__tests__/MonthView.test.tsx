import React from 'react';
import { render, fireEvent, cleanup } from '@testing-library/react-native';

// Desktop Month page (calendar.md → Desktop calendar): a fixed 6-week grid,
// timed events as dot + title + start time, clicks select into the inspector,
// a day number opens Day view.

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

jest.mock('../useDesktopDays', () => ({
  useDesktopDays: (dates: string[]) => ({
    ready: true,
    days: Object.fromEntries(
      dates.map((d) => [
        d,
        d === '2026-12-14'
          ? {
              allDay: [{ key: 'h', title: 'Hanukkah', color: '#43A047', kind: 'holiday' }],
              timed: [{ key: 't', title: 'Dentist', color: '#1976D2', startMin: 570, endMin: 630, eventId: 'ev1' }],
            }
          : { allDay: [], timed: [] },
      ])
    ),
  }),
}));

import MonthView from '../MonthView';
import { DesktopCalendarContext, DesktopCalendarApi } from '../DesktopCalendarContext';

const api = (): DesktopCalendarApi => ({
  selectEvent: jest.fn(),
  selectedEventId: null,
  createEvent: jest.fn(),
  menuAction: jest.fn(),
  openDay: jest.fn(),
  dragToCreate: false,
});

const layout = { nativeEvent: { layout: { width: 1000, height: 720, x: 0, y: 0 } } };

afterEach(cleanup);

it('lists a day’s items and selects an event into the inspector', async () => {
  const a = api();
  const view = await render(
    <DesktopCalendarContext.Provider value={a}>
      <MonthView date="2026-12-14" today="2026-12-14" onSelectDate={jest.fn()} />
    </DesktopCalendarContext.Provider>
  );
  // The grid sizes its rows from its measured height.
  await fireEvent(view.getByTestId('month-grid'), 'layout', layout);
  view.getByText('Hanukkah');
  view.getByText('Dentist');
  view.getByText('9:30 AM');
  await fireEvent.press(view.getByText('Dentist'));
  expect(a.selectEvent).toHaveBeenCalledWith('ev1', '2026-12-14');
  expect(mockNavigate).not.toHaveBeenCalled();
});

it('opens a day in Day view from its number', async () => {
  const a = api();
  const view = await render(
    <DesktopCalendarContext.Provider value={a}>
      <MonthView date="2026-12-14" today="2026-12-14" onSelectDate={jest.fn()} />
    </DesktopCalendarContext.Provider>
  );
  await fireEvent(view.getByTestId('month-grid'), 'layout', layout);
  await fireEvent.press(view.getByLabelText(new Date('2026-12-14T12:00:00').toDateString().replace(/^/, 'Open ')));
  expect(a.openDay).toHaveBeenCalledWith('2026-12-14');
});
