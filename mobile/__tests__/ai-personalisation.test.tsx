// req: AI-010
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { Alert } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { AIPreferences, LearnedPreference } from '@/features/assistant/api';
import { i18n } from '@/i18n';

import AIPersonalisationScreen from '../app/settings/ai-personalisation';

const mockApi = { get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn() };
const mockRouter = { push: jest.fn(), back: jest.fn() };

jest.mock('@/api', () => ({ ...jest.requireActual('@/api'), getApiClient: () => mockApi }));
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  Stack: { Screen: () => null },
}));

async function renderUi(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  return await render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 0, left: 0, right: 0, bottom: 0 },
      }}
    >
      <QueryClientProvider client={client}>{ui}</QueryClientProvider>
    </SafeAreaProvider>,
  );
}

function item(overrides: Partial<LearnedPreference>): LearnedPreference {
  return {
    kind: 'likes_category',
    value: 'museum',
    source: 'learned',
    signals: { saved_places: 0, kept_items: 0, removed_items: 0, reviews: 0 },
    ...overrides,
  };
}

const learned: AIPreferences = {
  learning_enabled: true,
  reset_at: null,
  items: [
    item({ signals: { saved_places: 3, kept_items: 1, removed_items: 0, reviews: 0 } }),
    item({
      kind: 'avoids_category',
      value: 'bar',
      signals: { saved_places: 0, kept_items: 0, removed_items: 2, reviews: 1 },
    }),
    item({ kind: 'interest', value: 'food', source: 'profile' }),
    item({ kind: 'travel_style', value: 'slow travel', source: 'profile' }),
  ],
};

beforeEach(async () => {
  jest.clearAllMocks();
  for (const fn of [mockApi.get, mockApi.post, mockApi.put, mockApi.delete]) fn.mockReset();
  await i18n.changeLanguage('en');
});

describe('AI personalisation settings', () => {
  it('is off by default and turns learning on', async () => {
    mockApi.get.mockResolvedValue({ learning_enabled: false, reset_at: null, items: [] });
    mockApi.put.mockResolvedValue({ ...learned, items: [] });
    await renderUi(<AIPersonalisationScreen />);

    expect(await screen.findByTestId('ai-learning-off')).toBeTruthy();
    expect(screen.getByTestId('ai-learning-switch').props.value).toBe(false);
    await fireEvent(screen.getByTestId('ai-learning-switch'), 'valueChange', true);
    await waitFor(() =>
      expect(mockApi.put).toHaveBeenCalledWith('/v1/ai/preferences', {
        body: { learning_enabled: true },
      }),
    );
    expect(await screen.findByTestId('ai-learned-empty')).toBeTruthy();
    expect(screen.getByTestId('ai-reset')).toBeDisabled();
  });

  it('lists what was learned with its evidence and the profile entries apart', async () => {
    mockApi.get.mockResolvedValue(learned);
    await renderUi(<AIPersonalisationScreen />);

    const museum = await screen.findByTestId('ai-pref-likes_category-museum');
    expect(museum).toHaveTextContent(/Enjoys: Museum/);
    expect(museum).toHaveTextContent(/3 saved places · 1 kept in a trip/);
    expect(screen.getByTestId('ai-pref-avoids_category-bar')).toHaveTextContent(
      /Tends to skip: Bar/,
    );
    expect(screen.getByTestId('ai-pref-avoids_category-bar')).toHaveTextContent(
      /2 removed from trips · 1 review/,
    );
    expect(screen.getByTestId('ai-profile-list')).toHaveTextContent(/Interest: Food/);
    expect(screen.getByTestId('ai-profile-list')).toHaveTextContent(/Travel style: slow travel/);

    await fireEvent.press(screen.getByTestId('ai-edit-profile'));
    expect(mockRouter.push).toHaveBeenCalledWith('/settings/profile');
  });

  it('resets after confirming and can turn learning off', async () => {
    mockApi.get.mockResolvedValue(learned);
    mockApi.post.mockResolvedValue({
      learning_enabled: true,
      reset_at: '2026-12-22T12:00:00Z',
      items: learned.items.filter((entry) => entry.source === 'profile'),
    });
    mockApi.put.mockResolvedValue({ learning_enabled: false, reset_at: null, items: [] });
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_title, _body, buttons) => {
      buttons?.find((button) => button.style === 'destructive')?.onPress?.();
    });
    await renderUi(<AIPersonalisationScreen />);

    await fireEvent.press(await screen.findByTestId('ai-reset'));
    expect(alert).toHaveBeenCalledWith(
      'Reset learned preferences?',
      expect.any(String),
      expect.any(Array),
    );
    alert.mockRestore();
    await waitFor(() => expect(mockApi.post).toHaveBeenCalledWith('/v1/ai/preferences/reset'));
    expect(await screen.findByTestId('ai-learned-empty')).toBeTruthy();
    expect(screen.getByTestId('ai-profile-list')).toHaveTextContent(/Interest: Food/);

    await fireEvent(screen.getByTestId('ai-learning-switch'), 'valueChange', false);
    await waitFor(() =>
      expect(mockApi.put).toHaveBeenCalledWith('/v1/ai/preferences', {
        body: { learning_enabled: false },
      }),
    );
    expect(await screen.findByTestId('ai-learning-off')).toBeTruthy();
  });
});
