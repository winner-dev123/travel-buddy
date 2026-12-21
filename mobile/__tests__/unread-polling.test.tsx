// req: NOTIF-001, OFF-003
import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';

import { NotificationBell } from '@/components/NotificationBell';
import { UNREAD_POLL_MS } from '@/features/account/useUnreadCount';
import { useRealtimeStore } from '@/features/realtime/store';
import { i18n } from '@/i18n';
import { bindQueryFocusManager, isFocusedAppState } from '@/offline/connectivity';

const mockApi = { get: jest.fn() };
jest.mock('@/api', () => ({ ...jest.requireActual('@/api'), getApiClient: () => mockApi }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));

async function renderBell() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  return await render(
    <QueryClientProvider client={client}>
      <NotificationBell testID="bell" />
    </QueryClientProvider>,
  );
}

beforeEach(async () => {
  await i18n.changeLanguage('en');
  mockApi.get.mockReset();
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
  useRealtimeStore.getState().setStatus('idle');
});

describe('unread count without realtime', () => {
  it('re-reads the count while the realtime connection is down', async () => {
    useRealtimeStore.getState().setStatus('waiting');
    mockApi.get.mockResolvedValueOnce({ count: 0 }).mockResolvedValue({ count: 2 });
    await renderBell();
    expect(screen.queryByTestId('bell-unread')).toBeNull();

    await act(async () => {
      jest.advanceTimersByTime(UNREAD_POLL_MS);
    });

    expect(await screen.findByTestId('bell-unread')).toHaveTextContent('2');
    expect(mockApi.get).toHaveBeenCalledWith('/v1/notifications/unread-count');
  });

  it('does not poll while realtime is online (frames keep the count current)', async () => {
    useRealtimeStore.getState().setStatus('online');
    mockApi.get.mockResolvedValue({ count: 1 });
    await renderBell();
    expect(await screen.findByTestId('bell-unread')).toHaveTextContent('1');

    await act(async () => {
      jest.advanceTimersByTime(UNREAD_POLL_MS * 3);
    });

    expect(mockApi.get).toHaveBeenCalledTimes(1);
  });
});

describe('app focus', () => {
  it('counts only the active app state as focused', () => {
    expect(isFocusedAppState('active')).toBe(true);
    expect(isFocusedAppState('background')).toBe(false);
    expect(isFocusedAppState('inactive')).toBe(false);
  });

  it('tells TanStack Query when the app leaves and returns to the foreground', () => {
    let listener: ((status: AppStateStatus) => void) | undefined;
    const remove = jest.fn();
    const spy = jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
      listener = handler as (status: AppStateStatus) => void;
      return { remove } as unknown as ReturnType<typeof AppState.addEventListener>;
    });

    const unbind = bindQueryFocusManager();
    act(() => listener?.('background'));
    expect(focusManager.isFocused()).toBe(false);
    act(() => listener?.('active'));
    expect(focusManager.isFocused()).toBe(true);

    unbind();
    expect(remove).toHaveBeenCalled();
    spy.mockRestore();
  });
});
