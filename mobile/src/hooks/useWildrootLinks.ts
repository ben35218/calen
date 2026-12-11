import { useEffect, useState } from 'react';
import { Linking } from 'react-native';
import { StackActions, type NavigationContainerRefWithCurrent } from '@react-navigation/native';
import { isUnlocked, subscribeLockState } from '../lib/e2ee';
import { calendarApi } from '../api';
import {
  captureWildrootLink,
  newEventPrefill,
  openEventRoute,
  peekPendingWildrootLink,
  subscribePendingWildrootLink,
  takePendingWildrootLink,
  wildrootDefaultCalendar,
} from '../lib/wildroot';
import type { RootStackParamList } from '../navigation/types';

// The launch URL is read once per process — getInitialURL keeps returning it
// for the app's whole life, and it must not reopen the form on every remount.
let initialUrlRead = false;

// Wildroot → Calen (spec: features/calendar.md — Wildroot): a
// `householdcalendar://new-event?…` link opens the New Event form prefilled;
// a `householdcalendar://event?id=…&date=…` link opens that event's detail
// view on that day (or the calendar on that day when the event is gone).
// Links are captured ALWAYS (cold start via getInitialURL, warm via the 'url'
// event), even signed out or locked, and held in lib/wildroot until `ready`
// (signed in, past onboarding, full app shell) AND the E2EE vault is unlocked —
// then pushed as a fresh EventForm. The person reviews and taps Save; nothing
// saves on its own.
export function useWildrootLinks(
  navRef: NavigationContainerRefWithCurrent<RootStackParamList>,
  ready: boolean,
) {
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const bump = () => setTick((t) => t + 1);
    if (!initialUrlRead) {
      initialUrlRead = true;
      Linking.getInitialURL()
        .then((url) => {
          captureWildrootLink(url);
        })
        .catch(() => {});
    }
    const sub = Linking.addEventListener('url', ({ url }) => {
      captureWildrootLink(url);
    });
    const unsubPending = subscribePendingWildrootLink(bump);
    const unsubLock = subscribeLockState(bump);
    return () => {
      sub.remove();
      unsubPending();
      unsubLock();
    };
  }, []);

  useEffect(() => {
    if (!ready || !peekPendingWildrootLink() || !isUnlocked()) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let tries = 0;
    const attempt = async () => {
      if (cancelled) return;
      // The container may still be mounting the app shell (sign-in just
      // finished) — wait for it, briefly.
      if (!navRef.isReady()) {
        if (++tries <= 40) timer = setTimeout(attempt, 150);
        return;
      }
      const pending = peekPendingWildrootLink();
      if (!pending) return;
      if (pending.kind === 'new-event') {
        const calendarId = await wildrootDefaultCalendar();
        if (cancelled || !isUnlocked()) return;
        // A newer link that arrived meanwhile re-runs this effect instead.
        if (peekPendingWildrootLink() !== pending) return;
        takePendingWildrootLink();
        // push, not navigate: an EventForm already open (mid-edit) stays put
        // underneath instead of having its params swapped.
        navRef.dispatch(StackActions.push('EventForm', { prefill: newEventPrefill(pending.link, calendarId) }));
        return;
      }
      // Look the event up before showing anything: a deleted event, or one
      // from another account, lands on the calendar's day instead of an
      // error page. openEventRoute never throws.
      const route = await openEventRoute(pending.link, (id) => calendarApi.getEvent(id));
      if (cancelled || !isUnlocked()) return;
      if (peekPendingWildrootLink() !== pending) return;
      takePendingWildrootLink();
      try {
        if (route.name === 'CalendarHome') navRef.navigate('CalendarHome');
        else navRef.dispatch(StackActions.push(route.name, route.params));
      } catch {
        // A navigator mid-teardown (sign-out racing the link) — drop it.
      }
    };
    // A beat for the first screen of a freshly mounted shell to settle.
    timer = setTimeout(attempt, 250);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [ready, tick, navRef]);
}
