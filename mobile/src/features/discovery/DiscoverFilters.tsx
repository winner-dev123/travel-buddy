import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/Form';
import { ChipGroup, LanguagesField, TravelStylesField } from '@/features/account/ProfileFields';
import { INTERESTS } from '@/features/account/profileOptions';
import { useAppTheme } from '@/theme/useAppTheme';

import { filterCount, NO_FILTERS, type DiscoverFilters } from './api';

/**
 * DISC-005: narrow the next companion search by travel styles, interests and spoken languages.
 * Folded away until opened; the count of active choices shows on the toggle.
 */
export function DiscoverFiltersPanel({
  value,
  onChange,
  openSignal = 0,
}: {
  value: DiscoverFilters;
  onChange: (next: DiscoverFilters) => void;
  /** Each new value opens the panel (the Companions "Smart match" tile). */
  openSignal?: number;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const [open, setOpen] = useState(openSignal > 0);
  // A new signal opens the panel (adjusting state while rendering, not in an effect).
  const [seenSignal, setSeenSignal] = useState(openSignal);
  if (openSignal !== seenSignal) {
    setSeenSignal(openSignal);
    if (openSignal > 0) setOpen(true);
  }
  const count = filterCount(value);
  const label = count ? t('discovery.filters.active', { count }) : t('discovery.filters.title');

  return (
    <View style={{ gap: theme.spacing[3] }}>
      <Pressable
        onPress={() => setOpen((current) => !current)}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ expanded: open }}
        style={({ pressed }) => [
          styles.toggle,
          {
            borderColor: count ? theme.colors.primary : theme.colors.borderAccent,
            borderRadius: theme.radii.md,
            minHeight: theme.minTouchTarget,
            paddingHorizontal: theme.spacing[4],
            opacity: pressed ? 0.8 : 1,
          },
        ]}
        testID="discovery-filters-toggle"
      >
        <Ionicons name="options-outline" size={18} color={theme.colors.primary} />
        <Text style={[theme.typography.label, styles.fill, { color: theme.colors.textPrimary }]}>
          {label}
        </Text>
        <Ionicons
          name={open ? 'chevron-up' : 'chevron-down'}
          size={18}
          color={theme.colors.textSecondary}
        />
      </Pressable>
      {open ? (
        <View
          style={[
            styles.panel,
            {
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.borderAccent,
              borderRadius: theme.radii.lg,
              padding: theme.spacing[4],
              gap: theme.spacing[4],
            },
          ]}
          testID="discovery-filters"
        >
          <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
            {t('discovery.filters.hint')}
          </Text>
          <TravelStylesField
            label={t('discovery.filters.styles')}
            value={value.travelStyles}
            onChange={(travelStyles) => onChange({ ...value, travelStyles })}
            testID="discovery-filter-style"
          />
          <ChipGroup
            label={t('discovery.filters.interests')}
            options={INTERESTS.map((interest) => ({
              value: interest,
              label: t(`onboarding.interests.${interest}`),
            }))}
            selected={value.interests}
            onChange={(interests) => onChange({ ...value, interests })}
            testID="discovery-filter-interest"
          />
          <LanguagesField
            label={t('discovery.filters.languages')}
            hint=""
            value={value.languages}
            onChange={(languages) => onChange({ ...value, languages })}
            testID="discovery-filter-language"
          />
          {count ? (
            <Button
              label={t('discovery.filters.clear')}
              variant="ghost"
              onPress={() => onChange(NO_FILTERS)}
              testID="discovery-filters-clear"
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1 },
  panel: { borderWidth: StyleSheet.hairlineWidth },
});
