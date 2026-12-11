import React, { useEffect, useState } from 'react';
import { View, ScrollView, StyleSheet, TouchableOpacity, Platform } from 'react-native';
import { Text } from '../../components/Text';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import {
  CALENDARS,
  CalendarDef,
  CustomCalendar,
  useCalendarVisibility,
  useCalendarColors,
  refreshCustomCalendars,
  setCalendarArchived,
} from '../../lib/calendarPrefs';
import { SwipeableRow } from '../../components/ui';
import type { CalendarGroupItem } from '../../hooks/useCalendarGroups';
import WildrootShareCard from '../../components/WildrootShareCard';
import { useCalendarGroups } from '../../hooks/useCalendarGroups';
import { ADDON_CALENDAR_IDS, useOwnedAddons } from '../../lib/addons';
import { useBilling } from '../../hooks/useBilling';
import { colors, spacing } from '../../theme';
import type { CalendarStackParamList } from '../../navigation/CalendarNavigator';

// Feature home screen the Open pill on a calendar's row launches —
// mirrors LINK_TARGETS in client/src/views/CalendarsView.vue.
const LINK_TARGETS: Record<string, keyof CalendarStackParamList> = {
  maintenance: 'MaintenanceHome',
  chores: 'ChoresHome',
  recipes: 'KitchenHome',
  trips: 'Trips',
  birthdays: 'Birthdays',
  weather: 'Weather',
};

// "Meals, Maintenance, Trips, Occasions & Chores" — the storefront row's subtitle.
function listNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}`;
}

// Calendars grouped by who can see them. Rows are single-purpose: tapping a
// row toggles that calendar's visibility (persisted to AsyncStorage; drives
// the calendar grid + events list), and navigation lives in the explicit
// trailing control — an accent "Open" pill for feature-backed calendars, an
// info button (edit form / holidays editor) for the rest. Built-ins delete
// from Edit Calendar; Add Calendar (the header +) restores them. Locked
// add-on calendars collapse into the permanent storefront row closing
// HOUSEHOLD (it stays once everything is owned — stable entry point).
export default function CalendarsScreen() {
  const nav = useNavigation<NativeStackNavigationProp<CalendarStackParamList>>();
  const { visibility, setVisible } = useCalendarVisibility();
  const { colors: calColors } = useCalendarColors();
  const { isUnlocked } = useOwnedAddons();
  // The billing query refreshes the owned-add-on cache used by isUnlocked.
  useBilling();
  // Pick up calendars a housemate shared since the last background refresh.
  useEffect(() => {
    void refreshCustomCalendars();
  }, []);

  // Sections and their contents both honour what the user arranged in Colors &
  // Order — the section sequence (HOUSEHOLD → JUST ME → SHARED by default) and
  // the calendars within each. Holiday calendars are custom records, so they
  // sort by who can see them alongside subscriptions and hand-made calendars.
  // Locked add-on calendars leave the HOUSEHOLD group and are named on the
  // storefront row below it instead.
  const { groups, archived } = useCalendarGroups();
  // The ARCHIVED section starts collapsed — the point of archiving is to get
  // calendars out of the way — and its header row expands it in place.
  const [archiveOpen, setArchiveOpen] = useState(false);

  // Locked add-ons in the store's canonical order (matches the AddOns screen).
  const lockedAddons = ADDON_CALENDAR_IDS.filter((id) => !isUnlocked(id))
    .map((id) => CALENDARS.find((c) => c.id === id))
    .filter((c): c is CalendarDef => !!c);

  // The storefront row names every add-on calendar (the full catalog, in store
  // order) with no price — the store screen does the selling. Once everything
  // is owned the subtitle flips to the "All add-ons added" status line.
  const allAddonNames = ADDON_CALENDAR_IDS
    .map((id) => CALENDARS.find((c) => c.id === id)?.name)
    .filter((n): n is string => !!n);

  // The tappable toggle body of a row: a leading Apple-style on/off circle + name
  // (+subtitle). The whole area flips visibility; dimming signals "hidden by
  // choice". The circle carries the calendar's color (dimmed when hidden), so
  // no separate accent bar is needed.
  const toggleArea = (
    id: string,
    name: string,
    tint: string,
    on: boolean,
    subtitle?: string | null
  ) => (
    <TouchableOpacity
      style={styles.toggleArea}
      activeOpacity={0.7}
      onPress={() => setVisible(id, !on)}
      accessibilityRole="switch"
      accessibilityState={{ checked: on }}
      accessibilityLabel={`${name} calendar`}
      accessibilityHint={on ? 'Hides its events on the calendar' : 'Shows its events on the calendar'}
    >
      {/* Apple-style on/off control: a filled check-circle when the calendar is
          shown, an empty circle when hidden — tinted with the calendar's color. */}
      <Ionicons
        name={on ? 'checkmark-circle' : 'ellipse-outline'}
        size={24}
        color={tint}
        style={!on && styles.circleOff}
      />
      <View style={styles.nameWrap}>
        <Text style={[styles.name, !on && styles.nameOff]}>{name}</Text>
        {subtitle ? <Text style={styles.nameSub}>{subtitle}</Text> : null}
      </View>
    </TouchableOpacity>
  );

  // Every row carries the edit (info) button — the one consistent path to a
  // calendar's color/alerts/delete. Feature-backed calendars additionally get
  // the Open pill to their home screen, so neither destination is buried.
  // Every row swipes left to Archive (or Unarchive, inside ARCHIVED) — the
  // Mail-style filing action. Not destructive and undone by the opposite
  // swipe, so it commits without a confirm.
  const withArchiveSwipe = (id: string, name: string, isArchived: boolean, row: React.ReactNode) => (
    <SwipeableRow
      key={id}
      onDelete={() => setCalendarArchived(id, !isArchived)}
      label={isArchived ? 'Unarchive' : 'Archive'}
      icon={isArchived ? 'arrow-undo-outline' : 'archive-outline'}
      color={colors.textMuted}
      actionStyle={styles.swipeAction}
      accessibilityLabel={`${isArchived ? 'Unarchive' : 'Archive'} ${name}`}
    >
      {row}
    </SwipeableRow>
  );

  const renderItem = (item: CalendarGroupItem, isArchived = false) =>
    item.kind === 'default'
      ? withArchiveSwipe(item.id, item.cal.name, isArchived, renderDefault(item.cal))
      : withArchiveSwipe(item.id, item.cal.name, isArchived, renderCustom(item.cal));

  const renderDefault = (cal: CalendarDef) => {
    const on = visibility[cal.id] !== false;
    const link = LINK_TARGETS[cal.id];
    const tint = calColors[cal.id] ?? cal.color;
    return (
      <View key={cal.id} style={styles.row}>
        {toggleArea(cal.id, cal.name, tint, on)}
        {link ? (
          <TouchableOpacity
            style={[styles.openPill, { borderColor: tint }]}
            activeOpacity={0.7}
            onPress={() => nav.navigate(link as any)}
            accessibilityRole="button"
            accessibilityLabel={`Open ${cal.name}`}
          >
            <Text style={[styles.openPillText, { color: tint }]}>Open</Text>
          </TouchableOpacity>
        ) : null}
        <TouchableOpacity
          style={styles.infoBtn}
          activeOpacity={0.7}
          onPress={() => nav.navigate('AddCalendar', { calendarId: cal.id })}
          accessibilityRole="button"
          accessibilityLabel={`Edit ${cal.name} calendar`}
        >
          <Ionicons name="information-circle-outline" size={22} color={colors.textMuted} />
        </TouchableOpacity>
      </View>
    );
  };

  // Custom rows share the default rows' anatomy: the edit (info) button opens
  // the Edit Calendar form, and holiday calendars — whose "feature home" is
  // their holidays editor (which days show) — additionally get the Open pill.
  // The subtitle names the kind and — in the SHARED group, where rows would
  // otherwise be unexplained — the sharing direction ("Shared by you · N" /
  // "Shared with you"). Household-wide calendars skip the direction; their
  // group says it.
  const renderCustom = (cal: CustomCalendar) => {
    const on = visibility[cal.id] !== false;
    const isHoliday = !!cal.holiday;
    const kind = isHoliday ? 'Holidays' : cal.feedUrl ? 'Subscription' : null;
    const sharedCount = cal.sharedWith.length + cal.sharedWithOutside.length;
    const direction = !cal.mine
      ? 'Shared with you'
      : !cal.sharedWithHousehold && sharedCount > 0
      ? `Shared by you · ${sharedCount} ${sharedCount === 1 ? 'contact' : 'contacts'}`
      : null;
    const subtitle = [kind, direction].filter(Boolean).join(' · ') || null;
    return (
      <View key={cal.id} style={styles.row}>
        {toggleArea(cal.id, cal.name, cal.color, on, subtitle)}
        {isHoliday ? (
          <TouchableOpacity
            style={[styles.openPill, { borderColor: cal.color }]}
            activeOpacity={0.7}
            onPress={() => nav.navigate('Holidays', { calendarId: cal.id })}
            accessibilityRole="button"
            accessibilityLabel={`Open ${cal.name}`}
          >
            <Text style={[styles.openPillText, { color: cal.color }]}>Open</Text>
          </TouchableOpacity>
        ) : null}
        <TouchableOpacity
          style={styles.infoBtn}
          activeOpacity={0.7}
          onPress={() => nav.navigate('AddCalendar', { calendarId: cal.id })}
          accessibilityRole="button"
          accessibilityLabel={`Edit ${cal.name} calendar`}
        >
          <Ionicons name="information-circle-outline" size={22} color={colors.textMuted} />
        </TouchableOpacity>
      </View>
    );
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {groups
        // HOUSEHOLD always renders — it hosts the permanent storefront row,
        // even if every household calendar is deleted/locked.
        .filter((g) => g.items.length > 0 || g.key === 'household')
        .map((group) => (
          <View key={group.key} style={styles.group}>
            <Text style={styles.groupLabel}>{group.label}</Text>
            {/* Built-in and custom rows are one sequence in the order the user
                arranged, so a custom calendar sits wherever they put it. */}
            {group.items.map((item) => renderItem(item))}

            {/* The permanent Add-ons entry: the group's closing row, where
                locked calendars would otherwise sit. Full saturation —
                purchasable, not disabled; the store screen does the selling.
                It stays once everything is owned (subtitle flips to status)
                so the entry point keeps its learned location and future
                add-ons surface here without a new affordance. */}
            {group.key === 'household' ? (
              <TouchableOpacity
                style={styles.storeRow}
                activeOpacity={0.7}
                onPress={() => nav.navigate('AddOns' as any)}
                accessibilityRole="button"
                accessibilityLabel="Add-ons"
                accessibilityHint="Opens the add-ons store"
              >
                <Ionicons name="storefront-outline" size={22} color={colors.primary} />
                <View style={styles.nameWrap}>
                  <Text style={styles.storeTitle}>Add-ons</Text>
                  <Text style={styles.nameSub}>
                    {lockedAddons.length === 0 ? 'All add-ons added' : listNames(allAddonNames)}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
              </TouchableOpacity>
            ) : null}
          </View>
        ))}

      {/* ARCHIVED: calendars the user filed away, collapsed by default and
          hidden on the calendar (setCalendarArchived turned them off). Rows
          keep the normal toggle, so an archived calendar can still be peeked
          at without unarchiving it. */}
      {archived.length > 0 ? (
        <View style={styles.group}>
          <TouchableOpacity
            style={styles.archiveHeader}
            activeOpacity={0.7}
            onPress={() => setArchiveOpen((o) => !o)}
            accessibilityRole="button"
            accessibilityState={{ expanded: archiveOpen }}
            accessibilityLabel={`Archived calendars, ${archived.length}`}
          >
            <Text style={[styles.groupLabel, styles.archiveLabel]}>
              ARCHIVED · {archived.length}
            </Text>
            <Ionicons
              name={archiveOpen ? 'chevron-down' : 'chevron-forward'}
              size={14}
              color={colors.textMuted}
            />
          </TouchableOpacity>
          {archiveOpen ? archived.map((item) => renderItem(item, true)) : null}
        </View>
      ) : null}

      <View style={styles.manageCard}>
        <TouchableOpacity
          style={styles.manageRow}
          activeOpacity={0.7}
          onPress={() => nav.navigate('CalendarColors')}
        >
          <Ionicons name="options-outline" size={20} color={colors.primary} />
          <Text style={styles.manageText}>Calendar colors & order</Text>
          <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
        </TouchableOpacity>
        <View style={styles.manageDivider} />
        <TouchableOpacity
          style={styles.manageRow}
          activeOpacity={0.7}
          onPress={() => nav.navigate('PrintCalendar')}
        >
          <Ionicons name="print-outline" size={20} color={colors.primary} />
          <Text style={styles.manageText}>Print</Text>
          <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
        </TouchableOpacity>
      </View>

      {/* Wildroot (iOS, on-device only): today's events from one calendar go
          to the companion app through the shared App Group file. */}
      {Platform.OS === 'ios' ? <WildrootShareCard style={styles.wildroot} /> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.md, paddingBottom: spacing.xl },
  group: { marginBottom: spacing.lg },
  groupLabel: { fontSize: 11, fontWeight: '700', color: colors.textMuted, letterSpacing: 1, marginBottom: spacing.sm },
  archiveHeader: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 4 },
  archiveLabel: { marginBottom: 0 },
  swipeAction: { borderRadius: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  toggleArea: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 8 },
  circleOff: { opacity: 0.35 },
  name: { fontSize: 16, color: colors.text },
  nameWrap: { flex: 1 },
  nameSub: { fontSize: 12, color: colors.textMuted, marginTop: 1 },
  nameOff: { opacity: 0.4 },
  openPill: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 5 },
  openPillText: { fontSize: 13, fontWeight: '600' },
  infoBtn: { padding: 6 },
  storeRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: 12, paddingHorizontal: spacing.md, backgroundColor: colors.surface, borderRadius: 12, borderWidth: 1, borderColor: colors.border, marginTop: spacing.sm },
  storeTitle: { fontSize: 15, fontWeight: '600', color: colors.text },
  wildroot: { marginTop: spacing.lg },
  manageCard: { backgroundColor: colors.surface, borderRadius: 12, borderWidth: 1, borderColor: colors.border },
  manageRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 12, paddingHorizontal: spacing.md },
  manageText: { flex: 1, fontSize: 15, fontWeight: '600', color: colors.text },
  manageDivider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border, marginLeft: spacing.md },
});
