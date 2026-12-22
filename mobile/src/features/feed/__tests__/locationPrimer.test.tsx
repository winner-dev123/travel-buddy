// req: SCR-015, LOC-001
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as Location from 'expo-location';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { i18n } from '@/i18n';

import { getCoarsePosition, type CoarsePosition } from '../location';
import { LocationPrimerHost } from '../LocationPrimer';
import { primerAvailable } from '../primerStore';

jest.mock('expo-location', () => ({
  getForegroundPermissionsAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
  getLastKnownPositionAsync: jest.fn(async () => ({
    coords: { latitude: 38.72231, longitude: -9.13934, accuracy: 30 },
    timestamp: Date.parse('2026-12-22T10:00:00Z'),
  })),
  getCurrentPositionAsync: jest.fn(),
  Accuracy: { Balanced: 3 },
}));

const current = Location.getForegroundPermissionsAsync as jest.Mock;
const request = Location.requestForegroundPermissionsAsync as jest.Mock;

async function renderHost() {
  return await render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 0, left: 0, right: 0, bottom: 0 },
      }}
    >
      <LocationPrimerHost />
    </SafeAreaProvider>,
  );
}

/** Starts a location request and lets the primer (if any) come up; `result` settles later. */
async function locate(): Promise<{ result: Promise<CoarsePosition> }> {
  let result!: Promise<CoarsePosition>;
  await act(async () => {
    result = getCoarsePosition();
  });
  return { result };
}

beforeEach(async () => {
  jest.clearAllMocks();
  request.mockResolvedValue({ status: 'granted' });
  await i18n.changeLanguage('en');
});

it('explains why before the OS asks the first time, and asks only after Continue', async () => {
  current.mockResolvedValue({ status: 'undetermined' });
  await renderHost();
  const { result: pending } = await locate();
  expect(await screen.findByTestId('location-primer')).toBeTruthy();
  expect(screen.getByText('Use your location?')).toBeTruthy();
  expect(
    screen.getByText(
      "Your location is rounded and used only to find your city. It isn't stored or shown to anyone.",
    ),
  ).toBeTruthy();
  expect(request).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('location-primer-continue'));
  await expect(pending).resolves.toMatchObject({ status: 'granted', near: '38.722,-9.139' });
  expect(request).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(screen.queryByTestId('location-primer')).toBeNull());
});

it('"Not now" leaves the OS question for later', async () => {
  current.mockResolvedValue({ status: 'undetermined' });
  await renderHost();
  const { result: pending } = await locate();
  await fireEvent.press(await screen.findByTestId('location-primer-not-now'));
  await expect(pending).resolves.toEqual({ status: 'denied' });
  expect(request).not.toHaveBeenCalled();
});

it('skips the primer once the OS has an answer', async () => {
  current.mockResolvedValue({ status: 'granted' });
  await renderHost();
  await expect((await locate()).result).resolves.toMatchObject({ status: 'granted' });
  expect(screen.queryByTestId('location-primer')).toBeNull();

  // Denied before: the OS answers by itself (it can't ask again), no primer either.
  current.mockResolvedValue({ status: 'denied' });
  request.mockResolvedValue({ status: 'denied' });
  await expect((await locate()).result).resolves.toEqual({ status: 'denied' });
  expect(screen.queryByTestId('location-primer')).toBeNull();
});

it('asks the OS directly when no primer is on screen', async () => {
  current.mockResolvedValue({ status: 'undetermined' });
  expect(primerAvailable()).toBe(false);
  await expect(getCoarsePosition()).resolves.toMatchObject({ status: 'granted' });
  expect(current).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledTimes(1);
});
