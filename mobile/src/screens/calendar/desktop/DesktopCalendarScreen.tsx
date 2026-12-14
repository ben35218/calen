import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, StyleSheet, TouchableOpacity, Alert } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { Text, FixedText } from '../../../components/Text';
import AssistantButton from '../../../components/AssistantButton';
import { colors, spacing } from '../../../theme';
import { calendarApi } from '../../../api';
import { openRecord } from '../../../lib/e2ee';
import { promptEventDelete } from '../../../lib/eventDelete';
import { ymd } from '../../../lib/calendar';
import { runsOnMac } from '../../../lib/runsOnMac';
import { useAiEnabled } from '../../../lib/privacyPrefs';
import { useAuth } from '../../../store/auth';
import { useE2eeLocked } from '../../../hooks/useE2eeLocked';
import { useInvitationsCount } from '../../../hooks/useInvitationsCount';
import { useDesktopKeys, DesktopKey } from '../../../../modules/calen-desktop';
import type { CalendarStackParamList } from '../../../navigation/CalendarNavigator';
import TimelineView from '../dayview/TimelineView';
import { TodayHandle } from '../todayHandle';
import { DesktopCalendarContext, DesktopCalendarApi } from './DesktopCalendarContext';
import Sidebar from './Sidebar';
import MonthView from './MonthView';
import YearView from './YearView';
import EventInspector from './EventInspector';
import { DESKTOP_VIEWS, DesktopView, rangePrefill, shiftDate, viewTitle, weekStart } from './desktopCalendar';

type Nav = NativeStackNavigationProp<CalendarStackParamList, 'CalendarHome'>;

// Calen on a Mac (or a wide iPad window): Apple Calendar for macOS's layout.
// Sidebar (mini month + calendar checkboxes) | toolbar + Day/Week/Month/Year |
// event inspector. Keyboard shortcuts and right-click menus come from the
// CalenDesktop native module; everything else reuses the phone's data,
// screens, and forms.
export default function DesktopCalendarScreen() {
  const navigation = useNavigation<Nav>();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const focused = useIsFocused();
  const aiEnabled = useAiEnabled();
  const { user } = useAuth();
  const dataLocked = useE2eeLocked();
  const invCount = useInvitationsCount();

  const today = ymd(new Date());
  const [view, setView] = useState<DesktopView>('week');
  const [date, setDate] = useState(today);
  const [miniMonth, setMiniMonth] = useState(today);
  const [sidebar, setSidebar] = useState(true);
  const [selected, setSelected] = useState<{ eventId: string; date: string } | null>(null);
  const [mainW, setMainW] = useState(0);
  const timelineRef = useRef<TodayHandle>(null);

  useEffect(() => setMiniMonth(date), [date]);

  const closeInspector = useCallback(() => setSelected(null), []);

  const createEvent = useCallback(
    (d: string, startMin?: number, endMin?: number) => {
      navigation.navigate(
        'EventForm',
        startMin != null && endMin != null ? { date: d, prefill: rangePrefill(d, startMin, endMin) } : { date: d }
      );
    },
    [navigation]
  );

  const deleteEvent = useCallback(
    async (eventId: string, d: string) => {
      try {
        const raw = (await calendarApi.getEvent(eventId)).data;
        if (raw.invitationId || raw.readOnly) {
          Alert.alert("Can't delete this event", 'It belongs to someone else’s calendar.');
          return;
        }
        const event = (await openRecord('CalendarEvent', raw)) as typeof raw;
        promptEventDelete(event as any, d, (perform) => {
          perform()
            .then(() => {
              qc.invalidateQueries({ queryKey: ['calendar'] });
              setSelected((s) => (s?.eventId === eventId ? null : s));
            })
            .catch(() => Alert.alert('Could not delete the event'));
        });
      } catch {
        Alert.alert('Could not load the event');
      }
    },
    [qc]
  );

  const api: DesktopCalendarApi = useMemo(
    () => ({
      selectEvent: (eventId, d) => setSelected({ eventId, date: d }),
      selectedEventId: selected?.eventId ?? null,
      createEvent,
      menuAction: (id, eventId, d) => {
        if (id === 'info') setSelected({ eventId, date: d });
        else if (id === 'edit') navigation.navigate('EventForm', { eventId, date: d });
        else if (id === 'delete') void deleteEvent(eventId, d);
      },
      openDay: (d) => {
        setDate(d);
        setView('day');
      },
      dragToCreate: runsOnMac(),
    }),
    [selected, createEvent, deleteEvent, navigation]
  );

  const goToday = () => {
    setDate(today);
    timelineRef.current?.scrollToToday(true);
  };

  useDesktopKeys(focused, (key: DesktopKey) => {
    switch (key) {
      case 'new': createEvent(date); break;
      case 'today': goToday(); break;
      case 'day': case 'week': case 'month': case 'year': setView(key); break;
      case 'prev': setDate((d) => shiftDate(view, d, -1)); break;
      case 'next': setDate((d) => shiftDate(view, d, 1)); break;
      case 'search': navigation.navigate('CalendarSearch'); break;
      case 'edit': if (selected) navigation.navigate('EventForm', { eventId: selected.eventId, date: selected.date }); break;
      case 'delete': if (selected) void deleteEvent(selected.eventId, selected.date); break;
      case 'close': setSelected(null); break;
      case 'sidebar': setSidebar((s) => !s); break;
    }
  });

  const title = viewTitle(view, view === 'week' ? weekStart(date) : date);
  const initial = user?.firstName?.charAt(0).toUpperCase() ?? '?';

  return (
    <DesktopCalendarContext.Provider value={api}>
      <View style={[styles.screen, { paddingTop: insets.top }]}>
        {/* ── Toolbar ── */}
        <View style={styles.toolbar}>
          <View style={styles.toolLeft}>
            <TouchableOpacity
              style={styles.avatar}
              onPress={() => navigation.navigate('ProfileHome')}
              accessibilityLabel={dataLocked ? 'Profile — encrypted data locked, action needed' : 'Profile'}
            >
              <FixedText style={styles.avatarText}>{initial}</FixedText>
              {dataLocked || invCount > 0 ? <View style={styles.badge} /> : null}
            </TouchableOpacity>
            <TouchableOpacity style={styles.toolBtn} onPress={() => setSidebar((s) => !s)} accessibilityLabel={sidebar ? 'Hide calendar list' : 'Show calendar list'}>
              <Ionicons name="albums-outline" size={19} color={colors.text} />
            </TouchableOpacity>
            <TouchableOpacity style={styles.toolBtn} onPress={() => createEvent(date)} accessibilityLabel="New event">
              <Ionicons name="add" size={24} color={colors.text} />
            </TouchableOpacity>
          </View>
          <View style={styles.segment} accessibilityRole="tablist">
            {DESKTOP_VIEWS.map((v) => (
              <TouchableOpacity
                key={v.key}
                style={[styles.segBtn, view === v.key && styles.segOn]}
                onPress={() => setView(v.key)}
                accessibilityRole="tab"
                accessibilityState={{ selected: view === v.key }}
              >
                <Text style={[styles.segText, view === v.key && styles.segTextOn]}>{v.label}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <View style={styles.toolRight}>
            <TouchableOpacity style={styles.toolBtn} onPress={() => navigation.navigate('CalendarSearch')} accessibilityLabel="Search">
              <Ionicons name="search" size={19} color={colors.text} />
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.body}>
          {sidebar ? (
            <Sidebar
              date={date}
              today={today}
              onSelectDate={setDate}
              onManage={() => navigation.navigate('Calendars')}
              miniMonth={miniMonth}
              onMiniMonth={setMiniMonth}
            />
          ) : null}

          <View style={styles.main} onLayout={(e) => setMainW(e.nativeEvent.layout.width)}>
            {/* ── Title row: month/year + ‹ Today › ── */}
            <View style={styles.titleRow}>
              <Text style={styles.titleBold}>
                {title.bold} <Text style={styles.titleLight}>{title.light}</Text>
              </Text>
              <View style={styles.pager}>
                <TouchableOpacity style={styles.pageBtn} onPress={() => setDate((d) => shiftDate(view, d, -1))} accessibilityLabel="Previous">
                  <Ionicons name="chevron-back" size={18} color={colors.text} />
                </TouchableOpacity>
                <TouchableOpacity style={styles.todayBtn} onPress={goToday} accessibilityLabel="Today">
                  <Text style={styles.todayText}>Today</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.pageBtn} onPress={() => setDate((d) => shiftDate(view, d, 1))} accessibilityLabel="Next">
                  <Ionicons name="chevron-forward" size={18} color={colors.text} />
                </TouchableOpacity>
              </View>
            </View>

            {view === 'day' ? (
              <TimelineView key="day" ref={timelineRef} anchor={date} dayCount={1} desktop onChangeAnchor={setDate} />
            ) : view === 'week' ? (
              <TimelineView key="week" ref={timelineRef} anchor={weekStart(date)} dayCount={7} desktop onChangeAnchor={setDate} />
            ) : view === 'month' ? (
              <MonthView date={date} today={today} onSelectDate={setDate} />
            ) : (
              <YearView date={date} today={today} width={mainW} onOpenDay={api.openDay} />
            )}

            {aiEnabled ? (
              <AssistantButton
                style={[styles.fab, { bottom: insets.bottom + spacing.lg }]}
                onPress={() => navigation.navigate('Assistant', { initial: 'calendar' })}
              />
            ) : null}
          </View>

          {selected ? (
            <EventInspector
              key={`${selected.eventId}|${selected.date}`}
              eventId={selected.eventId}
              date={selected.date}
              onClose={closeInspector}
            />
          ) : null}
        </View>
      </View>
    </DesktopCalendarContext.Provider>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  toolbar: {
    height: 52,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    backgroundColor: colors.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  toolLeft: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  toolRight: { flex: 1, flexDirection: 'row', justifyContent: 'flex-end' },
  toolBtn: { width: 36, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
  avatar: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.sm,
  },
  avatarText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  badge: { position: 'absolute', top: -1, right: -1, width: 10, height: 10, borderRadius: 5, backgroundColor: colors.error },
  segment: { flexDirection: 'row', backgroundColor: colors.surfaceElevated, borderRadius: 8, padding: 2 },
  segBtn: { paddingHorizontal: 16, paddingVertical: 5, borderRadius: 6 },
  segOn: { backgroundColor: '#48484A' },
  segText: { fontSize: 13, color: colors.textMuted, fontWeight: '500' },
  segTextOn: { color: colors.text, fontWeight: '600' },
  body: { flex: 1, flexDirection: 'row' },
  main: { flex: 1 },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  titleBold: { fontSize: 26, fontWeight: '700', color: colors.text },
  titleLight: { fontSize: 26, fontWeight: '300', color: colors.text },
  pager: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surfaceElevated, borderRadius: 8 },
  pageBtn: { paddingHorizontal: 8, paddingVertical: 5 },
  todayBtn: { paddingHorizontal: 12, paddingVertical: 5 },
  todayText: { fontSize: 13, color: colors.text, fontWeight: '600' },
  fab: { position: 'absolute', right: spacing.lg },
});
