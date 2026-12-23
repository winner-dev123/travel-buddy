// req: NFR-008
import { render, screen } from '@testing-library/react-native';

import { ScreenTitle } from '@/components/ScreenTitle';
import { i18n } from '@/i18n';
import { useSettingsStore } from '@/state/settingsStore';

const LIGHT = require('../assets/brand/script-light.png') as number;
const DARK = require('../assets/brand/script-dark.png') as number;

beforeEach(async () => {
  useSettingsStore.setState({ themePreference: 'light' });
  await i18n.changeLanguage('en');
});

describe('screen title', () => {
  it('shows the hand-lettered app name above the title, named for screen readers', async () => {
    await render(<ScreenTitle brand title="Explore" testID="title" />);
    const script = screen.getByTestId('brand-script');
    expect(script.props.source).toBe(LIGHT);
    expect(screen.getByLabelText('Travel Buddy')).toBe(script);
    expect(screen.getByTestId('title')).toHaveTextContent('Explore');
  });

  it('uses the light lettering on the dark theme', async () => {
    useSettingsStore.setState({ themePreference: 'dark' });
    await render(<ScreenTitle brand title="Explore" />);
    expect(screen.getByTestId('brand-script').props.source).toBe(DARK);
  });

  it('keeps a plain eyebrow when there is no brand', async () => {
    await render(<ScreenTitle eyebrow="Plan" title="Trips" />);
    expect(screen.queryByTestId('brand-script')).toBeNull();
    expect(screen.getByText('Plan')).toBeTruthy();
  });
});
