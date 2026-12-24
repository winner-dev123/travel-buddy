import { act, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';

import { useSettingsStore } from '@/state/settingsStore';

import { AnimatedSplash, EXIT_MS, INTRO_MS, PIN_SIZE } from '../AnimatedSplash';

async function advance(ms: number) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

describe('AnimatedSplash', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('starts exactly like the native launch screen, then plays and hands over', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
    const onDone = jest.fn();
    await render(<AnimatedSplash onDone={onDone} />);

    // The same pin at the same size as app.json's expo-splash-screen image, so nothing jumps.
    const pin = screen.getByTestId('animated-splash-pin', { includeHiddenElements: true });
    expect(pin).toHaveStyle({ width: PIN_SIZE, height: PIN_SIZE });
    expect(
      screen.getByTestId('animated-splash-script', { includeHiddenElements: true }),
    ).toBeTruthy();
    // It blocks touches while it plays and is hidden from screen readers.
    const overlay = screen.getByTestId('animated-splash', { includeHiddenElements: true });
    expect(overlay).toHaveProp('pointerEvents', 'auto');
    expect(screen.queryByTestId('animated-splash')).toBeNull();

    await advance(INTRO_MS);
    expect(screen.getByTestId('animated-splash', { includeHiddenElements: true })).toHaveProp(
      'pointerEvents',
      'none',
    );

    await advance(EXIT_MS + 1500);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('keeps the light launch colours even when the app theme is dark', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
    useSettingsStore.setState({ themePreference: 'dark' });
    try {
      await render(<AnimatedSplash onDone={jest.fn()} />);
      // app.json's expo-splash-screen backgroundColor; the native screen can't follow the app.
      expect(screen.getByTestId('animated-splash', { includeHiddenElements: true })).toHaveStyle({
        backgroundColor: '#E4E0DB',
      });
    } finally {
      useSettingsStore.setState({ themePreference: 'light' });
    }
  });

  it('only fades with reduce motion on', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
    const onDone = jest.fn();
    await render(<AnimatedSplash onDone={onDone} />);
    await advance(1200);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('stops cleanly when the app unmounts it early', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
    const onDone = jest.fn();
    const view = await render(<AnimatedSplash onDone={onDone} />);
    await view.unmount();
    await advance(INTRO_MS + EXIT_MS + 1500);
    expect(onDone).not.toHaveBeenCalled();
  });
});
