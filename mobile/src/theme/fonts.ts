import { Inter_400Regular } from '@expo-google-fonts/inter/400Regular';
import { Inter_500Medium } from '@expo-google-fonts/inter/500Medium';
import { Inter_600SemiBold } from '@expo-google-fonts/inter/600SemiBold';
import { Inter_700Bold } from '@expo-google-fonts/inter/700Bold';
import { SourceSerif4_500Medium } from '@expo-google-fonts/source-serif-4/500Medium';
import { SourceSerif4_600SemiBold } from '@expo-google-fonts/source-serif-4/600SemiBold';
import { useFonts } from 'expo-font';

import { fontFamilies } from './tokens';

type FontFamilyName = (typeof fontFamilies)[keyof typeof fontFamilies];

/**
 * The app's typefaces (both SIL Open Font License), keyed by the family names the tokens use.
 * The `Record` type keeps this map and `fontFamilies` in step: a new family must be loaded here.
 */
export const appFonts: Record<FontFamilyName, number> = {
  SourceSerif4_500Medium,
  SourceSerif4_600SemiBold,
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
};

/**
 * True once the typefaces are registered, or loading failed: text then falls back to the system
 * font, which is better than an app that never opens.
 */
export function useAppFonts(): boolean {
  const [loaded, error] = useFonts(appFonts);
  return loaded || error !== null;
}
