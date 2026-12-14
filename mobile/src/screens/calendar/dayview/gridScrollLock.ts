import { createContext } from 'react';

// Lets a DayColumn freeze its TimelineGrid's scrolling while a Mac
// click-and-drag drafts an event, so the drag draws the event instead of
// scrolling the hours. Trackpad scrolling is untouched while nothing is held.
export const GridScrollLock = createContext<(locked: boolean) => void>(() => {});
