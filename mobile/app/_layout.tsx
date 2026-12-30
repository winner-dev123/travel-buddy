import { QueryClientProvider } from '@tanstack/react-query';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider, type Theme } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useState } from 'react';
import { Appearance, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { getApiClient, setAccessTokenRefresher } from '@/api';
import { refreshAccessToken, restoreSession } from '@/auth/session';
import { useSessionStore } from '@/auth/sessionStore';
import { usePush } from '@/features/push/usePush';
import { ActionSheetHost } from '@/components/ActionSheet';
import { InAppBannerHost } from '@/components/InAppBanner';
import { useAccountTimeZone } from '@/features/account/timeZone';
import { useStoreSettlement } from '@/features/billing/useStoreSettlement';
import { LocationPrimerHost } from '@/features/feed/LocationPrimer';
import { hydrateChatCache, persistChatCache } from '@/features/messages/chatCache';
import { InboxWatch } from '@/features/messages/InboxWatch';
import { hydrateOutbox } from '@/features/messages/outbox';
import { RealtimeConnection } from '@/features/realtime/RealtimeProvider';
import { hydrateTripCache, persistTripCache } from '@/features/trips/tripCache';
import { UpdateGate } from '@/features/update/UpdateGate';
import { useAppLanguage } from '@/i18n/appLanguage';
import { AnimatedSplash } from '@/launch/AnimatedSplash';
import { useLaunchScreen } from '@/launch/launchScreen';
import { bindQueryFocusManager, bindQueryOnlineManager } from '@/offline/connectivity';
import { createQueryClient, refetchWhenForegrounded } from '@/query/queryClient';
import { hydrateScreenCache, persistScreenCache } from '@/query/screenCache';
import { hydrateChatPreferences } from '@/state/chatPreferences';
import { useSettingsStore } from '@/state/settingsStore';
import { hydrateUiPreferences } from '@/state/uiPreferences';
import { useAppFonts } from '@/theme/fonts';
import { useAppTheme } from '@/theme/useAppTheme';

// A screen opened from a link (a shared story, a notification) sits on top of the tabs, so Back
// leads into the app instead of out of it.
export const unstable_settings = { anchor: '(tabs)' };

export default function RootLayout() {
  const [queryClient] = useState(createQueryClient);
  // The saved appearance is applied before the first frame, so the app never opens in the
  // wrong theme and then switches.
  useState(hydrateUiPreferences);
  // The chat look and any messages still waiting to be sent come back from the last run.
  useState(hydrateChatPreferences);
  useState(hydrateOutbox);
  // Recent chats from the last run, so they open even without a network.
  useState(() => hydrateChatCache(queryClient));
  // Trips and the trips opened last time, so they open offline after a cold start (TRIP-004).
  useState(() => hydrateTripCache(queryClient));
  // The feed and Explore as they were last time, drawn at once while they refresh.
  useState(() => hydrateScreenCache(queryClient));
  const theme = useAppTheme();
  const fontsReady = useAppFonts();
  useLaunchScreen(fontsReady);
  // The animated intro plays once per cold start, over the app as it loads underneath.
  const [introDone, setIntroDone] = useState(false);
  const themePreference = useSettingsStore((state) => state.themePreference);
  // The picked language, else the phone's; re-renders when the phone's language changes.
  useAppLanguage(queryClient);
  // Quiet hours and deadlines follow the phone's time zone.
  useAccountTimeZone(queryClient);

  // Native surfaces (keyboard, pickers, system dialogs) follow the app's appearance too.
  useEffect(() => {
    Appearance.setColorScheme(themePreference === 'system' ? 'unspecified' : themePreference);
  }, [themePreference]);

  // Navigation chrome (headers, the tab bar, the background behind transitions) uses the
  // same tokens as the screens.
  const navigationTheme = useMemo<Theme>(() => {
    const base = theme.scheme === 'dark' ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: {
        primary: theme.colors.primary,
        background: theme.colors.background,
        card: theme.colors.background,
        text: theme.colors.textPrimary,
        border: theme.colors.divider,
        notification: theme.colors.danger,
      },
      fonts: {
        regular: { fontFamily: theme.fonts.regular, fontWeight: 'normal' },
        medium: { fontFamily: theme.fonts.medium, fontWeight: 'normal' },
        bold: { fontFamily: theme.fonts.semibold, fontWeight: 'normal' },
        heavy: { fontFamily: theme.fonts.bold, fontWeight: 'normal' },
      },
    };
  }, [theme]);

  useEffect(() => bindQueryOnlineManager(), []);
  useEffect(() => bindQueryFocusManager(), []);
  useEffect(() => refetchWhenForegrounded(), []);
  useEffect(() => persistChatCache(queryClient), [queryClient]);
  useEffect(() => persistTripCache(queryClient), [queryClient]);
  useEffect(() => persistScreenCache(queryClient), [queryClient]);
  usePush();
  // Store purchases the server hasn't seen yet (store builds only).
  useStoreSettlement(queryClient);

  // Resume the platform session from the refresh token in secure storage (ADR-0003).
  useEffect(() => {
    setAccessTokenRefresher(() => refreshAccessToken(getApiClient()));
    if (useSessionStore.getState().status === 'restoring') {
      void Promise.resolve()
        .then(() => restoreSession(getApiClient()))
        .catch(() => useSessionStore.getState().setSignedOut());
    }
  }, []);

  if (!fontsReady) {
    // A few frames at most: the typefaces ship inside the app.
    return <View style={{ flex: 1, backgroundColor: theme.colors.background }} />;
  }

  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider value={navigationTheme}>
          <UpdateGate>
            <Stack
              screenOptions={{
                headerShown: false,
                contentStyle: { backgroundColor: theme.colors.background },
                headerStyle: { backgroundColor: theme.colors.background },
                headerTintColor: theme.colors.textPrimary,
                headerTitleStyle: { fontFamily: theme.fonts.semibold, fontSize: 17 },
                headerShadowVisible: false,
                headerBackButtonDisplayMode: 'minimal',
              }}
            >
              <Stack.Screen name="(tabs)" />
              <Stack.Screen name="(auth)" options={{ presentation: 'modal' }} />
              <Stack.Screen name="(onboarding)" />
              <Stack.Screen name="post/[id]" />
              <Stack.Screen name="compose" options={{ presentation: 'modal' }} />
              <Stack.Screen name="paywall" options={{ presentation: 'modal' }} />
              <Stack.Screen name="report" options={{ presentation: 'modal' }} />
              <Stack.Screen name="notifications" />
              <Stack.Screen name="user/[id]" />
              <Stack.Screen name="settings/profile" />
              <Stack.Screen name="settings/privacy" />
              <Stack.Screen name="settings/blocked" />
              <Stack.Screen name="settings/delete-account" />
              <Stack.Screen name="settings/appearance" />
              <Stack.Screen name="settings/chat" />
              <Stack.Screen name="discovery/consent" options={{ presentation: 'modal' }} />
              <Stack.Screen name="+not-found" />
            </Stack>
          </UpdateGate>
        </ThemeProvider>
        <RealtimeConnection />
        <InboxWatch />
        <InAppBannerHost />
        <ActionSheetHost />
        <LocationPrimerHost />
        <StatusBar style={theme.scheme === 'dark' ? 'light' : 'dark'} />
        {introDone ? null : <AnimatedSplash onDone={() => setIntroDone(true)} />}
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
