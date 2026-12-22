import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/components/Form';
import { scrims } from '@/theme/tokens';
import { useAppTheme } from '@/theme/useAppTheme';
import { useReduceMotion } from '@/theme/useReduceMotion';

import { answerLocationPrimer, registerPrimerHost, useLocationPrimer } from './primerStore';

type IoniconName = ComponentProps<typeof Ionicons>['name'];

const POINTS: { icon: IoniconName; key: 'nearby' | 'rounded' | 'later' }[] = [
  { icon: 'navigate-outline', key: 'nearby' },
  { icon: 'shield-checkmark-outline', key: 'rounded' },
  { icon: 'settings-outline', key: 'later' },
];

/** SCR-015: why the app asks for location, shown before the OS prompt. */
export function LocationPrimerContent() {
  const { t } = useTranslation();
  const theme = useAppTheme();
  return (
    <View style={{ gap: theme.spacing[4] }}>
      <View style={{ gap: theme.spacing[2] }}>
        <Text
          accessibilityRole="header"
          style={[theme.typography.title1, { color: theme.colors.textPrimary }]}
        >
          {t('onboarding.locationTitle')}
        </Text>
        <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
          {t('onboarding.locationHint')}
        </Text>
      </View>
      {POINTS.map((point) => (
        <View key={point.key} style={[styles.point, { gap: theme.spacing[3] }]}>
          <Ionicons name={point.icon} size={22} color={theme.colors.primary} accessible={false} />
          <Text style={[theme.typography.body, styles.fill, { color: theme.colors.textPrimary }]}>
            {t(`onboarding.locationPoints.${point.key}`)}
          </Text>
        </View>
      ))}
    </View>
  );
}

/** Rendered once in the root layout: the primer the location helper asks through. */
export function LocationPrimerHost() {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotion();
  const open = useLocationPrimer((state) => state.answer !== null);

  useEffect(() => registerPrimerHost(), []);

  return (
    <Modal
      visible={open}
      transparent
      animationType={reduceMotion ? 'none' : 'fade'}
      onRequestClose={() => answerLocationPrimer(false)}
      statusBarTranslucent
    >
      <Pressable
        style={styles.backdrop}
        onPress={() => answerLocationPrimer(false)}
        accessibilityRole="button"
        accessibilityLabel={t('onboarding.locationNotNow')}
        testID="location-primer-backdrop"
      >
        <Pressable
          style={[
            styles.sheet,
            {
              backgroundColor: theme.colors.surfaceRaised,
              borderColor: theme.colors.borderAccent,
              padding: theme.spacing[6],
              paddingBottom: Math.max(insets.bottom, theme.spacing[6]),
              gap: theme.spacing[5],
            },
          ]}
          testID="location-primer"
        >
          <LocationPrimerContent />
          <View style={{ gap: theme.spacing[2] }}>
            <Button
              label={t('onboarding.locationContinue')}
              icon="location-outline"
              onPress={() => answerLocationPrimer(true)}
              testID="location-primer-continue"
            />
            <Button
              label={t('onboarding.locationNotNow')}
              variant="ghost"
              onPress={() => answerLocationPrimer(false)}
              testID="location-primer-not-now"
            />
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  point: { flexDirection: 'row', alignItems: 'flex-start' },
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: scrims.backdrop },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
