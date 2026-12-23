import { useTranslation } from 'react-i18next';
import { Image } from 'react-native';

import { useAppTheme } from '@/theme/useAppTheme';

// The owner's hand-lettered "Travel buddy", recoloured to the palette: "Travel" in dark cinnamon
// and "buddy" in caramel on the light theme, cream and camel on the dark one.
const SCRIPT = {
  light: require('../../assets/brand/script-light.png') as number,
  dark: require('../../assets/brand/script-dark.png') as number,
};
/** Width over height of the artwork (614 x 150). */
const RATIO = 614 / 150;

/** The decorative app name above a top-level screen's title. Screen readers hear "Travel Buddy". */
export function BrandScript({ height = 34 }: { height?: number }) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  return (
    <Image
      source={SCRIPT[theme.scheme === 'dark' ? 'dark' : 'light']}
      style={{ height, width: Math.round(height * RATIO), marginLeft: -2, marginBottom: 2 }}
      resizeMode="contain"
      accessibilityRole="image"
      accessibilityLabel={t('common.appName')}
      testID="brand-script"
    />
  );
}
