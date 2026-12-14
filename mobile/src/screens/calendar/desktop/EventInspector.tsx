import React, { useEffect, useRef } from 'react';
import { View, StyleSheet } from 'react-native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import { HeaderCloseButton } from '../../../components/ui';
import { colors } from '../../../theme';
import EventDetailScreen from '../EventDetailScreen';

export const INSPECTOR_W = 360;

// The desktop inspector: the full event view (EventDetailScreen, unchanged)
// in a right-hand panel instead of a pushed page. It runs in a small nested
// stack — [InspectorRoot, EventDetail] — so the screen's own navigation keeps
// working:
//  - Edit / read-only redirects navigate to 'EventForm', which resolves to the
//    redirect route below and opens the real form on the root stack;
//  - every other route EventDetail opens isn't here, so it bubbles to the
//    root stack and pushes full-window as on the phone;
//  - a delete's goBack() pops back to InspectorRoot, which closes the panel.
const Inner = createNativeStackNavigator<any>();

function InspectorRoot({ onClose, eventId, date }: { onClose: () => void; eventId: string; date: string }) {
  const navigation = useNavigation<any>();
  const opened = useRef(false);
  useFocusEffect(
    React.useCallback(() => {
      if (!opened.current) {
        opened.current = true;
        navigation.navigate('EventDetail', { eventId, date });
      } else {
        onClose();
      }
    }, [navigation, eventId, date, onClose])
  );
  return <View style={styles.blank} />;
}

function EventFormRedirect() {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  useEffect(() => {
    navigation.getParent()?.navigate('EventForm', route.params);
    navigation.goBack();
  }, [navigation, route.params]);
  return <View style={styles.blank} />;
}

export default function EventInspector({
  eventId,
  date,
  onClose,
}: {
  eventId: string;
  date: string;
  onClose: () => void;
}) {
  return (
    <View style={styles.panel}>
      <Inner.Navigator
        initialRouteName="InspectorRoot"
        screenOptions={{
          headerStyle: { backgroundColor: colors.background },
          headerTintColor: '#fff',
          headerShadowVisible: false,
          contentStyle: { backgroundColor: colors.background },
        }}
      >
        <Inner.Screen name="InspectorRoot" options={{ headerShown: false, animation: 'none' }}>
          {() => <InspectorRoot onClose={onClose} eventId={eventId} date={date} />}
        </Inner.Screen>
        <Inner.Screen
          name="EventDetail"
          component={EventDetailScreen}
          options={{
            title: 'Event',
            animation: 'none',
            gestureEnabled: false,
            headerBackVisible: false,
            headerLeft: () => <HeaderCloseButton onPress={onClose} />,
          }}
        />
        <Inner.Screen name="EventForm" component={EventFormRedirect} options={{ headerShown: false, animation: 'none' }} />
      </Inner.Navigator>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    width: INSPECTOR_W,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderLeftColor: colors.border,
    backgroundColor: colors.background,
  },
  blank: { flex: 1, backgroundColor: colors.background },
});
