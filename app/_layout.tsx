import { Feather, Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useFonts } from 'expo-font';
import * as Notifications from 'expo-notifications';
import { Stack, usePathname, useRootNavigationState, useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { useEffect, useRef } from 'react';
import { StatusBar } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { NotificationProvider } from '../contexts/NotificationContext';
import { PauseSettingsProvider } from '../contexts/PauseSettingsContext';
import { QuestionnaireProvider } from '../contexts/QuestionnaireContext';
import { ThemeProvider, useTheme } from '../contexts/ThemeContext';
import { AuthProvider } from '../service/auth';
import { ThemedAlertHost } from '../src/components/ThemedAlert';
import '../src/services/backgroundLocationTask';
import { LIVE_TRACKING_ROUTE, LIVE_TRACKING_STOP_ACTION } from '../src/services/liveTrackingNotification';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

function RootSurface({ children }: { children: ReactNode }) {
  const { isDark } = useTheme();
  const router = useRouter();
  const pathname = usePathname();
  const navigationState = useRootNavigationState();
  const handledNotificationIds = useRef(new Set<string>());

  useEffect(() => {
    if (!navigationState?.key) return;

    const openTrackingScreen = (response: Notifications.NotificationResponse) => {
      const responseId = `${response.notification.request.identifier}:${response.actionIdentifier}`;
      if (handledNotificationIds.current.has(responseId)) return;
      handledNotificationIds.current.add(responseId);
      const data = response.notification.request.content.data as {
        screen?: string;
        trackingActive?: boolean;
        workoutSummary?: boolean;
      };
      console.info('[NotificationLifecycle] NOTIFICATION_CLICKED', {
        screen: data.screen ?? null,
        trackingActive: Boolean(data.trackingActive),
        action: response.actionIdentifier,
      });
      if (data.screen === LIVE_TRACKING_ROUTE && data.trackingActive) {
        const alreadyOnTrackingScreen = pathname.endsWith('/screens/map');
        if (alreadyOnTrackingScreen && response.actionIdentifier !== LIVE_TRACKING_STOP_ACTION) return;
        router.replace({
          pathname: LIVE_TRACKING_ROUTE,
          params: response.actionIdentifier === LIVE_TRACKING_STOP_ACTION
            ? { notificationAction: LIVE_TRACKING_STOP_ACTION }
            : undefined,
        });
      } else if (data.screen === LIVE_TRACKING_ROUTE && data.workoutSummary) {
        router.replace({ pathname: '/(app)/activity' });
      }
    };

    const subscription = Notifications.addNotificationResponseReceivedListener(openTrackingScreen);
    void Notifications.getLastNotificationResponseAsync().then((response) => {
      if (response) openTrackingScreen(response);
    });

    return () => subscription.remove();
  }, [navigationState?.key, pathname, router]);

  return <>
    <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} translucent backgroundColor="transparent" />
    <SafeAreaView style={{ flex: 1 }} edges={['bottom']}>
      {children}
      <ThemedAlertHost />
    </SafeAreaView>
  </>;
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    ...Ionicons.font,
    ...Feather.font,
    ...MaterialCommunityIcons.font,
  });

  if (!fontsLoaded && !fontError) {
    return null;
  }
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <PauseSettingsProvider>
          <RootSurface>
            <AuthProvider>
              <NotificationProvider>
                <QuestionnaireProvider>
                  <Stack screenOptions={{ headerShown: false }}>
                    <Stack.Screen name="index" />
                    <Stack.Screen name="oauthredirect" />
                    <Stack.Screen name="zyapp" />
                    <Stack.Screen name="zyrun" />
                    <Stack.Screen name="(auth)" />
                    <Stack.Screen name="(app)" />
                  </Stack>
                </QuestionnaireProvider>
              </NotificationProvider>
            </AuthProvider>
          </RootSurface>
        </PauseSettingsProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
