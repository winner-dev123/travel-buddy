import NetInfo, { useNetInfo, type NetInfoState } from '@react-native-community/netinfo';
import { focusManager, onlineManager } from '@tanstack/react-query';
import { AppState, Platform, type AppStateStatus } from 'react-native';

type ConnectivitySnapshot = Pick<NetInfoState, 'isConnected' | 'isInternetReachable'>;

/**
 * `null` means "not determined yet". It is treated as online so that the UI
 * does not flash an offline state at launch. Requests still fail fast and
 * surface `ApiNetworkError('offline')` if there is truly no network.
 */
export function isOnlineState(state: ConnectivitySnapshot): boolean {
  return state.isConnected !== false && state.isInternetReachable !== false;
}

export function useIsOnline(): boolean {
  return isOnlineState(useNetInfo());
}

/**
 * Lets TanStack Query pause and resume network requests with connectivity.
 * Call once at app start. Returns the unsubscribe function.
 */
export function bindQueryOnlineManager(): () => void {
  onlineManager.setEventListener((setOnline) =>
    NetInfo.addEventListener((state) => setOnline(isOnlineState(state))),
  );
  return () => onlineManager.setEventListener(() => undefined);
}

/** Whether an app state counts as "focused" for TanStack Query. */
export function isFocusedAppState(status: AppStateStatus): boolean {
  return status === 'active';
}

/**
 * Lets TanStack Query refetch stale queries when the app comes back to the
 * foreground (React Native has no window focus events). This matters most when
 * the realtime connection is unavailable, as on the serverless staging API.
 * Call once at app start. Returns the unsubscribe function.
 */
export function bindQueryFocusManager(): () => void {
  if (Platform.OS === 'web') return () => undefined;
  focusManager.setEventListener((setFocused) => {
    const subscription = AppState.addEventListener('change', (status) =>
      setFocused(isFocusedAppState(status)),
    );
    return () => subscription.remove();
  });
  return () => focusManager.setEventListener(() => undefined);
}
