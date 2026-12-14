import { createContext, useContext } from 'react';

// Hooks the shared calendar pieces (DayColumn, AllDayRow) into the desktop
// shell. Outside the shell the context is null and those pieces keep their
// phone behavior (tap pushes EventDetail, hold pushes EventForm).
export type DesktopCalendarApi = {
  // Show an event in the inspector panel instead of pushing EventDetail.
  selectEvent: (eventId: string, date: string) => void;
  selectedEventId: string | null;
  // Open the full EventForm for a new event over [startMin, endMin) on `date`.
  createEvent: (date: string, startMin?: number, endMin?: number) => void;
  // A right-click menu pick (eventMenuItems ids: info / edit / delete).
  menuAction: (id: string, eventId: string, date: string) => void;
  // Switch to Day view on `date`.
  openDay: (date: string) => void;
  // Click-and-drag on the hour grid creates an event (Mac pointer only —
  // on an iPad a drag must keep scrolling the grid).
  dragToCreate: boolean;
};

export const DesktopCalendarContext = createContext<DesktopCalendarApi | null>(null);

export function useDesktopCalendar(): DesktopCalendarApi | null {
  return useContext(DesktopCalendarContext);
}
